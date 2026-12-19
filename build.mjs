// `npm run build`: the files jev-browser.rovira.sh publishes, copied into dist/ for the Worker
// (wrangler.jsonc) to serve as they are. An allowlist, so a new file in the repository is not
// published until it is named here: the site, the scripts it imports and links to, the skill and
// the licence. Nothing else, so never .env, docs/ or the tests; and no dotfile inside them either
// (a .DS_Store a Mac leaves in site/ is not the site's).
import { cpSync, realpathSync, rmSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What is published, at the same path it has in the repository. */
export const PUBLISHED = ["site", "scripts", "SKILL.md", "LICENSE"];

/** Copies PUBLISHED from the repository into `out`, emptied first. */
export function build(out = fileURLToPath(new URL("dist/", import.meta.url))) {
  rmSync(out, { recursive: true, force: true });
  for (const path of PUBLISHED) {
    cpSync(fileURLToPath(new URL(path, import.meta.url)), `${out}/${path}`, {
      recursive: true,
      filter: source => !basename(source).startsWith("."),
    });
  }
  return out;
}

// Run as a command (`node build.mjs`), not imported: compared as real paths, so a checkout reached
// through a symlink (macOS's /tmp) still builds.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) build();
