// Loaded into scripts/jev.mjs by browser.test.mjs with `node --import`. It answers in Jev's place
// from the test's script, so no request leaves the machine, and it starts no browser but the test's.
import { appendFileSync } from "node:fs";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const { CHROME_PATH, STAND_IN_SCRIPT, STAND_IN_LOG } = process.env;
const script = JSON.parse(STAND_IN_SCRIPT);
let value; // what the last TYPE wants typed, for the follow-up question that picks a --text

function misuse(why) { // exit, or jev.mjs would report it as a failure of the API
  console.error(`stand-in: ${why}`);
  process.exit(99);
}

/** The key whose description names what the script asked for. */
function find(criteria, [operation, label, option]) {
  const key = Object.keys(criteria).find(k => criteria[k].element.endsWith(` "${label}"`) && (operation !== "SELECT" || criteria[k].option === option));
  return key ?? misuse(`${operation} "${label}" ${option ?? ""} is not offered`);
}

globalThis.fetch = async (url, { method, body } = {}) => {
  if (url !== "https://api.typesafe.ai/v1/systemone") misuse(`unexpected request to ${url}`);
  if (method === "HEAD") return new Response();
  appendFileSync(STAND_IN_LOG, body + "\n");
  const { questions } = JSON.parse(body);
  const choose = choice => ({ choice, probabilities: { [choice]: 0.9 } });
  if (questions.value) return Response.json({ answers: { value: choose(Object.keys(questions.value.criteria).find(k => questions.value.criteria[k] === value)) } });

  const next = script.shift() ?? misuse("the script ran out of answers");
  if (next.network) throw new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: next.network }) });
  if (next.status) return Response.json({ error: next.error ?? "refused" }, { status: next.status });
  const operation = next[0];
  if (!(operation in questions.operation.criteria)) misuse(`${operation} is not offered`);
  value = next[2];
  const answers = Object.fromEntries(Object.entries(questions).map(([name, { criteria }]) =>
    [name, choose(name === "operation" ? operation : name === `${operation.toLowerCase()}_target` ? find(criteria, next) : Object.keys(criteria)[0])]));
  return Response.json({ answers, usage: { input_tokens: 1, output_tokens: 1 } });
};

const { spawn } = childProcess;
childProcess.spawn = (binary, flags, options) => {
  if (binary !== CHROME_PATH) misuse(`refusing to start ${binary}`);
  const browser = spawn(binary, ["--use-mock-keychain", "--disable-background-networking", "--disable-component-update", ...flags], options);
  process.on("exit", () => { try { process.kill(-browser.pid, "SIGKILL"); } catch {} }); // whatever a failed run left open
  return browser;
};
syncBuiltinESMExports();
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(98)); // the test's timeout, or Ctrl-C
