# Working on this repository

Using the skill to drive a browser? Read [SKILL.md](SKILL.md) instead. This file is for changing the code.

- `scripts/core.mjs` also runs in the browser, on the site: no Node APIs in it.
- `site/app.js` has a second executor. Live mode asks through `core.mjs`, then clicks, types, selects and
  presses Enter with its own code. Keep it in step with `scripts/jev.mjs` and `scripts/browser.mjs`. No test loads it, so
  try a change there by hand.
- A fix starts with a failing test: in `test/browser.test.mjs` when it concerns a page, in `test/core.test.mjs`
  when it concerns what Jev is asked or how its answer is read. A known bug has a `todo` test there: fix it, drop the `todo`.
- `npm test` runs everything, without a key. Check that the browser tests ran: without a test browser they are
  skipped, and only CI fails for it. README.md, "Layout", says how to get one.
- Have the diff reviewed in a fresh session before merging. A push to `main` deploys the site.

| You changed | Also do |
| --- | --- |
| The prompt or the questions sent to Jev (`core.mjs`) | The recorded demos (`site/traces/`, the README's video and step log) do not show the effect until they are run again, which needs the owner's key. Say so in the pull request |
| An operation: added, removed or renamed | Both executors, the list in SKILL.md ("Operations") and the count at the top of README.md |
| A command-line flag or a summary field | `--help` for a flag; SKILL.md and README.md for both |
| The shape of a `--trace` file | `site/app.js`, which replays them, old ones included |
| A recording in `site/traces/` | Its `.notes.json`, one note per step; for Hacker News, also the README's walkthrough, step log and timings |
| A file the site needs, outside `site/` and `scripts/` | Name it in `build.mjs`, or it is not published |
| The site or `worker.mjs` | Look at it: `npm run build && npx wrangler@4.176.0 dev` |
