// npm run check -- my-app.json
// npm run check -- my-app.json --only link-reuse
// Runs the three checks, or the ones named after --only, on an app on this
// computer. Ends with 0 when they all ran and found nothing, 1 when a hole was
// proven, and 2 when a check could not run, because "not tested" is not a pass.

import { readFile } from "node:fs/promises";
import { Postbox } from "../lib/agentboxd.ts";
import { ACCOUNTS, runHttp } from "../lib/httpRun.ts";
import { SAY, type CheckId } from "../lib/findings.ts";
import { localAdapter, loginProblem, readArgs, readConfig } from "../lib/localApp.ts";
import { TOKEN_PATH, checkGate, makeToken } from "../lib/ownership.ts";

const NAMES = {
  "link-reuse": "Same link twice",
  "old-link-after-new": "Old link after a new one",
  "account-existence": "Which emails exist",
};

let postbox: Postbox | null = null;

// Real inboxes for the run, made only after the owner file was found. Without a
// key it says so in one line, and the checks that need no mail still run.
async function openPostbox(only: CheckId[]): Promise<Postbox | null> {
  try {
    if (!process.env.AGENTBOXD_API_KEY) process.loadEnvFile(".env.local");
  } catch {} // no such file: the key may still be missing, which is handled next
  const key = process.env.AGENTBOXD_API_KEY;
  if (!key) {
    console.log("AGENTBOXD_API_KEY is not set, so no mail can be read. Only the check that needs no mail can run.");
    return null;
  }
  return Postbox.open(["control", ...only.flatMap((c) => ACCOUNTS[c])], key, process.env.AGENTBOXD_API_URL);
}

async function closePostbox() {
  if (!postbox) return;
  const made = postbox.size;
  const left = await postbox.close();
  console.log(`${made} Agentboxd inboxes made for this run, ${made - left} deleted.${left ? ` ${left} could not be deleted and will wipe themselves within 15 minutes.` : ""}`);
}

async function main() {
  const { file, only } = readArgs(process.argv.slice(2));
  const config = readConfig(await readFile(file, "utf8"));

  const served = await fetch(config.origin + TOKEN_PATH, { redirect: "manual" })
    .then(async (r) => (r.ok ? (await r.text()).trim() : null))
    .catch(() => {
      throw new Error(`Nothing answered at ${config.origin}. Start your app first.`);
    });
  const gate = checkGate({ origin: config.origin, served });
  if (!gate.allowed) {
    throw new Error(`This only runs on an app you can add a file to.\nServe this line at ${config.origin}${TOKEN_PATH}, then run it again:\n\n${makeToken(config.origin)}\n`);
  }

  if ("type" in config.mail) postbox = await openPostbox(only);
  const app = localAdapter(config, undefined, undefined, postbox);
  const tag = `-${Date.now().toString(36)}`;
  const problem = await loginProblem(app, tag);
  if (problem) throw new Error(problem);

  const { findings, tally } = await runHttp(app, tag, only);
  console.log(`${app.name} at ${app.origin}`);
  console.log(`${tally.tried} tried: ${tally.proven} proven, ${tally.dropped} no hole found${tally.notTested ? `. ${tally.notTested} not tested, which is not a pass` : ""}`);
  for (const f of findings) {
    console.log(`  ${NAMES[f.check]}: ${SAY[f.verdict]}. ${f.because}`);
    if (f.verdict === "proven") console.log(`    An attacker needs first: ${f.attackerNeeds}`);
  }
  for (const m of postbox?.mails ?? []) {
    console.log(`Mail to ${m.to}, ${m.seconds} seconds after the request\n  From: ${m.from}\n  Subject: ${m.subject}\n  Link: ${m.link}`);
  }
  process.exitCode = tally.proven ? 1 : tally.notTested ? 2 : 0;
}

// Ctrl+C still deletes the inboxes.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void closePostbox().finally(() => process.exit(130)));
}

try {
  await main();
} catch (e) {
  console.log(`${(e as Error).message}\nNothing was tried.`);
  process.exitCode = 2;
}
await closePostbox();
