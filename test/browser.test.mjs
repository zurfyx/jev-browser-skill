// The real scripts/jev.mjs and browser.mjs, driving a real headless browser over small local pages.
// Only Jev is replaced: stand-in.mjs gives the answers each test scripts.
//
// The browser is JEV_TEST_BROWSER, or a Chrome for Testing that Playwright or Puppeteer downloaded
// (`npx playwright install chromium`). Never the installed one, and always on a throwaway profile.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const browser = process.env.JEV_TEST_BROWSER || [
  "Library/Caches/ms-playwright/chromium-*/chrome-mac*/*.app/Contents/MacOS/*",
  ".cache/ms-playwright/chromium-*/chrome-linux*/chrome",
  "AppData/Local/ms-playwright/chromium-*/chrome-win*/chrome.exe",
  ".cache/puppeteer/chrome/*/chrome-mac*/*.app/Contents/MacOS/*",
  ".cache/puppeteer/chrome/*/chrome-{linux,win}*/chrome{,.exe}",
].flatMap(pattern => globSync(pattern, { cwd: homedir() }).sort()).map(path => join(homedir(), path)).at(-1);
const found = Boolean(browser) && existsSync(browser);
const missing = `no test browser${browser ? ` at ${browser}` : ""}: run \`npx playwright install chromium\`, or set JEV_TEST_BROWSER`;

const PASSWORD = "correct horse battery";
const LONG = "word ".repeat(700);
const PAGES = {
  form: `<label>Name <input id=who></label><label>City <input id=city></label>
    <label>Colour <select id=colour><option>Red<option>Green<option>Blue</select></label>
    <button onclick="out.textContent = [who.value, city.value, colour.value].join(' / ')">Save</button><p id=out></p>`,
  search: `<form onsubmit="event.preventDefault(); out.textContent = 'Results for ' + q.value"><input id=q aria-label=Query></form><p id=out></p>`,
  login: `<label>User <input id=user></label><label>Password <input id=pw type=password></label>
    <button onclick="out.textContent = pw.value === '${PASSWORD}' ? 'Welcome ' + user.value : 'Wrong password'">Log in</button><p id=out></p>`,
  loading: `<p id=out>Loading</p><script>setTimeout(() => out.innerHTML = '<button>Ready</button>', 600)</script>`,
  inert: `<p>Nothing here.</p>`,
  dead: `<button>One</button><button>Two</button><button>Three</button>`,
  long: `<p>${LONG}</p>`,
  sizes: [61, 101].map(n => `<label>Size <select>${Array.from({ length: n }, (_, i) => `<option>Size ${i}`).join("")}</select></label>`).join(""),
  skinned: `<div style="position:relative;width:200px;height:30px"><select aria-label=Size style="width:200px;height:30px"><option>Small<option>Large</select>
    <div style="position:absolute;inset:0;background:#eee">Small</div></div>`,
  counter: `<button onclick="n.textContent = +n.textContent + 1">Add one</button><p>Count: <b id=n>0</b></p>`,
  slow: `<button onclick="this.remove(); out.textContent = 'Saving'; setTimeout(() => out.textContent = 'Saved', 5000)">Save</button><p id=out></p>`,
};

let server, origin, temp;
before(async () => {
  temp = mkdtempSync(join(tmpdir(), "jev-browser-test-"));
  server = createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><title>${request.url.slice(1)}</title>${PAGES[request.url.slice(1)] ?? ""}`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Starts the skill on a page, with Jev's answers scripted: ["CLICK", "Save"], { status: 401 }… */
async function start(page, script, args, extra = {}) {
  const dir = mkdtempSync(join(temp, "run-"));
  const [trace, log] = [join(dir, "trace.json"), join(dir, "requests")];
  const file = path => fileURLToPath(new URL(path, import.meta.url));
  const env = {
    ...process.env, CHROME_PATH: browser, JEV_PROFILE: join(dir, "own"), TYPESAFE_API_KEY: "test-key", JEV_DEBUG: "",
    STAND_IN_SCRIPT: JSON.stringify(script), STAND_IN_LOG: log, ...extra,
  };
  const ended = await new Promise(resolve => execFile(process.execPath,
    ["--import", new URL("stand-in.mjs", import.meta.url).href, file("../scripts/jev.mjs"), "--headless", "--url", `${origin}/${page}`, "--goal", "the goal", "--trace", trace, ...args],
    { env, timeout: 40000 }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
  assert.doesNotMatch(ended.stderr, /^stand-in:/m);
  return { ...ended, trace, log };
}

/** A run that gets as far as its summary. */
async function run(page, script, ...args) {
  const { code, stdout, stderr, trace, log } = await start(page, script, args);
  const summary = stdout.match(/^\{\n[^]*^\}$/m)?.[0];
  assert.ok(summary, `no summary was printed (exit ${code}): ${stderr}`);
  return { code, stdout, stderr, summary: JSON.parse(summary), traceText: readFileSync(trace, "utf8"), requests: readFileSync(log, "utf8") };
}

test("a test browser is available", { skip: !found && !process.env.CI && missing }, () => assert.ok(found, missing));

describe("the skill in a real browser", { skip: !found && missing, concurrency: 4 }, () => {
  test("types, selects and clicks, then stops when Jev says DONE", async () => {
    const { code, summary, traceText } = await run("form",
      [["TYPE", "Name", "Ada"], ["TYPE", "City", "London"], ["SELECT", "Colour", "Blue"], ["CLICK", "Save"], ["DONE"]], "--text", "Ada", "--text", "London");
    assert.match(summary.page_text, /Ada \/ London \/ Blue/);
    assert.equal(code, 0);
    assert.equal(summary.status, "done");
    assert.equal(summary.steps, 4);
    assert.ok(!("blocked_reason" in summary) && !("error" in summary) && !("page_text_cut" in summary) && !("options_left_out" in summary));
    const trace = JSON.parse(traceText);
    assert.deepEqual(trace.steps.map(s => s.decision.operation), ["TYPE", "TYPE", "SELECT", "CLICK", "DONE"]);
    assert.deepEqual(trace.result, summary);
  });

  test("ENTER submits the field just typed into", async () => {
    const { summary } = await run("search", [["TYPE", "Query", "Jev"], ["ENTER"], ["DONE"]], "--text", "Jev");
    assert.match(summary.page_text, /Results for Jev/);
  });

  test("WAIT looks again at a page that was still loading", async () => {
    const { summary } = await run("loading", [["WAIT"], ["WAIT"], ["CLICK", "Ready"], ["DONE"]]);
    assert.equal(summary.status, "done");
  });

  test("a secret reaches the password field and nothing else", async () => {
    const { summary, stdout, stderr, traceText, requests } = await run("login",
      [["TYPE", "User", "ada"], ["TYPE", "Password"], ["CLICK", "Log in"], ["DONE"]], "--text", "ada", "--secret", PASSWORD);
    assert.match(summary.page_text, /Welcome ada/);
    assert.match(stdout, /password "Password" ← "••••••"/);
    for (const output of [stdout, stderr, traceText, requests]) assert.ok(!output.includes(PASSWORD));
  });

  test("blocked_reason: Jev answered BLOCKED", async () => {
    const { code, summary } = await run("form", [["BLOCKED"]]);
    assert.equal(code, 1);
    assert.equal(summary.status, "blocked");
    assert.equal(summary.blocked_reason, "jev");
  });

  test("blocked_reason: Jev answered BLOCKED with no action on offer", async () => {
    for (const page of ["inert", "search"]) { // nothing there, or a field and no --text for it
      const { summary } = await run(page, [["BLOCKED"]]);
      assert.equal(summary.blocked_reason, "no_choices");
    }
  });

  test("blocked_reason: three WAITs changed nothing", async () => {
    const { summary } = await run("inert", [["WAIT"], ["WAIT"], ["WAIT"]]);
    assert.equal(summary.status, "blocked");
    assert.equal(summary.blocked_reason, "repeated_waits");
  });

  test("blocked_reason: three actions changed nothing", async () => {
    const { summary } = await run("dead", [["CLICK", "One"], ["CLICK", "Two"], ["CLICK", "Three"]]);
    assert.equal(summary.status, "blocked");
    assert.equal(summary.blocked_reason, "no_effect");
  });

  test("max_steps ends the run without a blocked_reason", async () => {
    const { code, summary } = await run("dead", [["CLICK", "One"]], "--max-steps", "1");
    assert.equal(code, 1);
    assert.equal(summary.status, "max_steps");
    assert.ok(!("blocked_reason" in summary));
  });

  test("page_text says when it was cut", async () => {
    const { summary } = await run("long", [["DONE"]]);
    assert.equal(summary.page_text.length, 2500);
    assert.equal(summary.page_text_cut, true);
  });

  test("dropdown options beyond the first 50 are reported, not sent", async () => {
    const { summary, stderr, requests } = await run("sizes", [["WAIT"], ["DONE"]]);
    // 61 and 101, less the one already selected, less 50
    assert.deepEqual(summary.options_left_out, [{ dropdown: "Size", left_out: 10 }, { dropdown: "Size", left_out: 50 }]);
    assert.equal(stderr.match(/options of dropdown "Size"/g).length, 2, "one warning per dropdown, not per step");
    assert.ok(!requests.includes("options_omitted"), "a note for the caller, not part of what Jev is asked");
  });

  for (const [name, failure, fix] of [
    ["401", { status: 401, error: "bad key test-key" }, /401.*TYPESAFE_API_KEY/],
    ["402", { status: 402 }, /402.*credit/],
    ["no network", { network: "ENOTFOUND" }, /ENOTFOUND.*network/],
  ]) {
    test(`${name}: the summary and the trace are still written, and name the fix`, async () => {
      const { code, summary, stderr, traceText } = await run("form", [["TYPE", "Name", "Ada"], failure], "--text", "Ada");
      assert.equal(code, 1);
      assert.equal(summary.status, "error");
      assert.match(summary.error, fix);
      assert.match(stderr, fix);
      assert.ok(!summary.error.includes("test-key"), "a trace gets shared; the key must not be in it");
      assert.equal(summary.steps, 1);
      assert.equal(summary.title, "form");
      const trace = JSON.parse(traceText);
      assert.equal(trace.steps.length, 1);
      assert.deepEqual(trace.result, summary);
    });
  }

  test("429 is tried three times, then reported with its fix", async () => {
    const { summary, requests } = await run("form", [{ status: 429 }, { status: 429 }, { status: 429 }]);
    assert.equal(summary.status, "error");
    assert.match(summary.error, /429.*wait/i);
    assert.equal(requests.trim().split("\n").length, 3);
  });

  test("a key with a line break in it is refused before anything starts, without printing it", async () => {
    const { code, stdout, stderr } = await start("form", [], [], { TYPESAFE_API_KEY: "first-key\nsecond-key" });
    assert.equal(code, 1);
    assert.match(stderr, /TYPESAFE_API_KEY/);
    assert.doesNotMatch(stdout + stderr, /first-key|second-key/);
  });

  // Known bugs, each written as the behaviour it should have.
  test("a native select under a painted skin is offered", { todo: "since #14 the snapshot offers only what a click would land on, but a SELECT needs no click" }, async () => {
    const { summary } = await run("skinned", [["SELECT", "Size", "Large"], ["DONE"]]);
    assert.equal(summary.status, "done");
  });

  test("a button that works can be clicked a third time", { todo: "a click is withheld after two tries on a page, even when both changed it" }, async () => {
    const { summary } = await run("counter", [["CLICK", "Add one"], ["CLICK", "Add one"], ["CLICK", "Add one"], ["DONE"]]);
    assert.match(summary.page_text, /3/);
  });

  test("a submit that takes five seconds can be waited for", { todo: "three WAITs without a change end the run, about two seconds in" }, async () => {
    const { summary } = await run("slow", [["CLICK", "Save"], ...Array(12).fill(["WAIT"])], "--max-steps", "13");
    assert.match(summary.page_text, /Saved/);
  });
});
