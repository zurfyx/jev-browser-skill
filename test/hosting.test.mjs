// The site's hosting (wrangler.jsonc, worker.mjs, build.mjs) and analytics against what the site
// is, so they cannot drift: production answers on the site's one address, only the allowlisted
// files are published, /api/jev keeps its contract, every page carries the one analytics beacon,
// and nothing of the previous host is left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker, { jev } from "../worker.mjs";
import { build, PUBLISHED } from "../build.mjs";

const read = f => readFileSync(f, "utf8");

/** The site's one address. */
const SITE = "https://jev-browser.rovira.sh";
/** The token of the site's own Web Analytics (the Cloudflare dashboard, site jev-browser.rovira.sh). */
const ANALYTICS_TOKEN = "d3ed63e91386421b93e488f82e337e14";
const host = new URL(SITE).host;

/** JSON with comments and trailing commas, as wrangler reads it. Strings are kept as they are. */
function jsonc(text) {
  const parts = [...text.matchAll(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[\s\S]/g)]
    .map(([part]) => part)
    .filter(part => !part.startsWith("//") && !part.startsWith("/*"));
  const kept = parts.filter((part, at) => {
    if (part !== ",") return true;
    const next = parts.slice(at + 1).find(after => !/^\s$/.test(after));
    return next !== "}" && next !== "]";
  });
  return JSON.parse(kept.join(""));
}
const config = jsonc(read("wrangler.jsonc"));

test("production answers on the site's one address, and nowhere else", () => {
  assert.deepEqual(config.routes, [{ pattern: `${host}/*`, zone_name: "rovira.sh" }]);
  assert.equal(config.workers_dev, false);
  assert.equal(config.main, "./worker.mjs");
  assert.equal(config.assets.directory, "./dist");
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.assets.html_handling, "none");
  assert.ok(read("README.md").includes(SITE));
});

test("only the allowlisted files are published, at their paths in the repository", t => {
  const out = build(mkdtempSync(join(tmpdir(), "jev-dist-")));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const files = readdirSync(out, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(out.length + 1))
    .sort();
  for (const file of files) {
    assert.ok(PUBLISHED.some(path => file === path || file.startsWith(`${path}/`)), file);
    assert.ok(!file.split("/").some(part => part.startsWith(".")), `${file} is a dotfile`);
  }
  // What the page loads, and what it and the README link to.
  for (const file of ["site/index.html", "site/app.js", "site/samples.js", "site/style.css", "scripts/core.mjs"]) {
    assert.ok(files.includes(file), file);
  }
  for (const [, href] of read("site/index.html").matchAll(/(?:src|href|value)="(\/[^"]+)"/g)) {
    assert.ok(files.includes(href.slice(1)), `site/index.html references ${href}, which is not published`);
  }
});

test("a dotfile inside a published folder is not published", t => {
  const stray = join("site", ".DS_Store");
  const existed = existsSync(stray);
  const out = mkdtempSync(join(tmpdir(), "jev-dist-"));
  t.after(() => {
    rmSync(out, { recursive: true, force: true });
    if (!existed) rmSync(stray, { force: true });
  });
  if (!existed) writeFileSync(stray, "x");
  build(out);
  assert.ok(!existsSync(join(out, "site", ".DS_Store")));
  assert.ok(existsSync(join(out, "site", "index.html")));
});

/** The Worker against a stand-in for the published files. */
function serve(paths) {
  const asked = [];
  const env = {
    ASSETS: {
      fetch: async request => {
        const { pathname } = new URL(request.url);
        asked.push(pathname);
        const file = paths[pathname];
        return file
          ? new Response(file.body, { headers: { "content-type": file.type, "cache-control": "public, max-age=0" } })
          : new Response("Not found", { status: 404 });
      },
    },
  };
  return { asked, get: (path, init) => worker.fetch(new Request(`https://${host}${path}`, init), env), env };
}

test("plain HTTP is redirected to HTTPS, with its path and query", async () => {
  const { asked, env } = serve({});
  const answer = await worker.fetch(new Request(`http://${host}/site/app.js?x=1`), env);
  assert.equal(answer.status, 308);
  assert.equal(answer.headers.get("location"), `https://${host}/site/app.js?x=1`);
  assert.deepEqual(asked, []);
  // The proxy refuses plain HTTP instead: a key sent that way must not be sent again.
  const api = await worker.fetch(new Request(`http://${host}/api/jev`, { method: "POST", headers: { "x-typesafe-key": "apikey_test" } }), env);
  assert.equal(api.status, 400);
  assert.deepEqual(await api.json(), { error: "Use https://" });
});

test("/ is the explainer, files are served as published, and every answer has the headers", async () => {
  const { asked, get } = serve({
    "/site/index.html": { body: "<html>", type: "text/html" },
    "/scripts/core.mjs": { body: "export {}", type: "text/javascript; charset=utf-8" },
  });
  const page = await get("/");
  assert.equal(await page.text(), "<html>");
  for (const path of ["/site", "/site/", "/site/index.html"]) assert.equal((await get(path)).status, 200, path);
  assert.deepEqual(asked.slice(0, 4), Array(4).fill("/site/index.html"));
  assert.equal((await get("/site/index.html?x=1")).status, 200);
  // Nothing marks a page no-transform, which would stop Cloudflare compressing it.
  assert.equal(page.headers.get("cache-control"), "public, max-age=0");
  // As Workers assets typed it, which a module script needs.
  const script = await get("/scripts/core.mjs");
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  const missing = await get("/test/repo.test.mjs");
  assert.equal(missing.status, 404);
  for (const answer of [page, script, missing]) {
    assert.equal(answer.headers.get("strict-transport-security"), "max-age=63072000");
    assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
  }
});

test("/api/jev forwards a POST with the visitor's key, and answers as TypeSafe did", async () => {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    return new Response('{"detail":"nope"}', { status: 403, headers: { "content-type": "application/json" } });
  };
  const logged = [];
  const log = console.log, error = console.error, warn = console.warn;
  console.log = console.error = console.warn = (...args) => logged.push(args.join(" "));
  try {
    const wrong = await jev(new Request(`https://${host}/api/jev`), send);
    assert.equal(wrong.status, 405);
    assert.deepEqual(await wrong.json(), { error: "POST only" });

    const keyless = await jev(new Request(`https://${host}/api/jev`, { method: "POST", body: "{}" }), send);
    assert.equal(keyless.status, 401);
    assert.deepEqual(await keyless.json(), { error: "Missing x-typesafe-key header" });
    assert.equal(calls.length, 0);

    const answer = await jev(
      new Request(`https://${host}/api/jev`, {
        method: "POST",
        headers: { "x-typesafe-key": "apikey_test", "content-type": "application/json" },
        body: '{"goal":"x"}',
      }),
      send,
    );
    assert.equal(answer.status, 403);
    assert.equal(await answer.text(), '{"detail":"nope"}');
    assert.equal(answer.headers.get("content-type"), "application/json");
    assert.match(answer.headers.get("x-upstream-ms"), /^\d+$/);
    assert.equal(calls[0].url, "https://api.typesafe.ai/v1/systemone");
    assert.equal(calls[0].init.headers.authorization, "Bearer apikey_test");
    assert.equal(calls[0].init.body, '{"goal":"x"}');
    const html = async () => new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "content-type": "text/html" } });
    const page = await jev(new Request(`https://${host}/api/jev`, { method: "POST", headers: { "x-typesafe-key": "apikey_test" } }), html);
    assert.equal(page.status, 502);
    assert.equal(page.headers.get("content-type"), "text/html");

    const empty = async () => new Response(null, { status: 204 });
    const none = await jev(new Request(`https://${host}/api/jev`, { method: "POST", headers: { "x-typesafe-key": "apikey_test" } }), empty);
    assert.equal(none.status, 204);

    const down = async () => { throw new TypeError("fetch failed"); };
    const unreachable = await jev(new Request(`https://${host}/api/jev`, { method: "POST", headers: { "x-typesafe-key": "apikey_test" } }), down);
    assert.equal(unreachable.status, 502);
    assert.deepEqual(await unreachable.json(), { error: "TypeSafe could not be reached" });
  } finally {
    Object.assign(console, { log, error, warn });
  }
  assert.ok(!logged.some(line => line.includes("apikey_test")), "the key is never logged");
});

test("the page names its one address, and links its author's site", () => {
  const html = read("site/index.html");
  // The page is also served at /site/index.html, and is linked with ?ref= and the like.
  const canonicals = [...html.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map(([, href]) => href);
  assert.deepEqual(canonicals, [`${SITE}/`]);
  assert.match(html, /<p class="colophon">© <a href="https:\/\/rovira\.sh">Gerard Rovira<\/a> · /);
});

test("the page carries the one Cloudflare Web Analytics beacon, with the site's token", () => {
  const html = read("site/index.html");
  const beacons = [...html.matchAll(/<script\b[^>]*\bsrc=["']https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js["'][^>]*>/g)];
  assert.equal(beacons.length, 1);
  const attribute = /\bdata-cf-beacon='([^']*)'/.exec(beacons[0][0])?.[1] ?? "";
  // spa: the page puts the open demo and step in its own address, which would count as more views.
  assert.deepEqual(JSON.parse(attribute), { token: ANALYTICS_TOKEN, spa: false });
});

test("nothing of the previous host is left", () => {
  for (const file of ["vercel.json", ".vercelignore", "api"]) assert.ok(!existsSync(file), file);
  assert.ok(!/\/_vercel\//.test(read("site/index.html")));
});
