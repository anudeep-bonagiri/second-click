// npm run check -- my-app.json
// Runs the three checks on an app on this computer. Ends with 0 when nothing
// was proven, 1 when a hole was, and 2 when the checks could not run.

import { readFile } from "node:fs/promises";
import { runHttp } from "../lib/httpRun.ts";
import { localAdapter, loginProblem, readConfig } from "../lib/localApp.ts";
import { TOKEN_PATH, checkGate, makeToken } from "../lib/ownership.ts";

const stop = (why: string): never => {
  console.log(`${why}\nNothing was tried.`);
  process.exit(2);
};

const NAMES = {
  "link-reuse": "Same link twice",
  "old-link-after-new": "Old link after a new one",
  "account-existence": "Which emails exist",
};

try {
  const file = process.argv[2] ?? stop("Say which file describes your app: npm run check -- my-app.json");
  const config = readConfig(await readFile(file, "utf8"));
  const app = localAdapter(config);
  const tag = `-${Date.now().toString(36)}`;

  const served = await fetch(app.origin + TOKEN_PATH, { redirect: "manual" })
    .then(async (r) => (r.ok ? (await r.text()).trim() : null))
    .catch(() => stop(`Nothing answered at ${app.origin}. Start your app first.`));
  const gate = checkGate({ origin: app.origin, served });
  if (!gate.allowed) stop(`This only runs on an app you can add a file to.\nServe this line at ${app.origin}${TOKEN_PATH}, then run it again:\n\n${makeToken(app.origin)}\n`);

  const problem = await loginProblem(app, tag);
  if (problem) stop(problem);

  const { findings, tally } = await runHttp(app, tag);
  console.log(`${app.name} at ${app.origin}`);
  console.log(`tried ${tally.tried} proven ${tally.proven} dropped ${tally.dropped}${tally.notTested ? ` not tested ${tally.notTested}` : ""}`);
  for (const f of findings) {
    console.log(`  ${NAMES[f.check]}: ${f.verdict.replace("-", " ")}. ${f.because}`);
    if (f.verdict === "proven") console.log(`    An attacker needs first: ${f.attackerNeeds}`);
  }
  process.exitCode = tally.proven ? 1 : 0;
} catch (e) {
  stop((e as Error).message);
}
