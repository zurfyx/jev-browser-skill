// jev-browser.rovira.sh's Worker (wrangler.jsonc). It runs first on every request:
//   - plain HTTP is redirected to the same address over HTTPS, but for /api/jev, which refuses it;
//   - POST /api/jev forwards one request to TypeSafe with the visitor's own key (below);
//   - /, /site and /site/ are the explainer, site/index.html; every other path is the file of that
//     name in dist/ (build.mjs), as it is, or a 404.
// Every answer carries HSTS and nosniff. Workers assets type each file by its extension, so the
// scripts the page imports (.mjs) are text/javascript, as browsers require of a module.
// Nothing marks a page no-transform, so Cloudflare compresses it on the way out; the rovira.sh
// zone adds no analytics of its own (README.md, "Deploy").

const UPSTREAM = "https://api.typesafe.ai/v1/systemone";

/** The paths, besides its own, that answer with site/index.html. */
const EXPLAINER = new Set(["/", "/site", "/site/"]);

/** On every answer. */
const HEADERS = {
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

/**
 * The one server-side piece: forwards a request to TypeSafe with the visitor's own key.
 * api.typesafe.ai does not allow browser origins, so the page cannot call it directly.
 * The key travels in a header for this request only; nothing is stored or logged.
 * @param {Request} request
 * @param {typeof fetch} send
 */
export async function jev(request, send = fetch) {
  if (request.method !== "POST") return json(405, { error: "POST only" });
  const key = request.headers.get("x-typesafe-key");
  if (!key) return json(401, { error: "Missing x-typesafe-key header" });
  let body;
  try {
    body = await request.text();
  } catch {
    return json(400, { error: "The request's body could not be read" });
  }
  const started = Date.now();
  let upstream;
  try {
    upstream = await send(UPSTREAM, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body,
    });
  } catch {
    // TypeSafe could not be reached: say so as the page reads errors, without the request.
    return json(502, { error: "TypeSafe could not be reached" });
  }
  // TypeSafe's answer, passed on as it arrives (none, for a status that has none).
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      // As TypeSafe labelled it: JSON, or an error page of its own.
      "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
      "x-upstream-ms": String(Date.now() - started),
    },
  });
}

/** With HEADERS added. */
function finish(answer) {
  const out = new Response(answer.body, answer);
  for (const [name, value] of Object.entries(HEADERS)) out.headers.set(name, value);
  return out;
}

export default {
  /**
   * @param {Request} request
   * @param {{ ASSETS: { fetch(request: Request): Promise<Response> } }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      // A key sent over plain HTTP has already crossed the network in the clear: refuse it, so
      // the mistake shows, rather than redirect it to be sent again.
      if (url.pathname === "/api/jev") return finish(json(400, { error: "Use https://" }));
      url.protocol = "https:";
      // 308: permanent, and the method is kept.
      return Response.redirect(url.href, 308);
    }
    if (url.pathname === "/api/jev") return finish(await jev(request));
    // The explainer, at the root and at the paths of its folder.
    const asset = EXPLAINER.has(url.pathname) ? new URL("/site/index.html", url) : url;
    return finish(await env.ASSETS.fetch(new Request(asset, request)));
  },
};
