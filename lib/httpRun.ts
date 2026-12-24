// The same three checks as runCore, driven over real HTTP against a target app
// you own. runCore walks the in-memory practice app; this walks a real server
// through a small adapter per target that knows its URLs and field names. The
// verdict still comes from the unchanged rule in findings.ts, so a run against
// a real library and a run against the practice app are judged the same way.
//
// Before any check, the ownership gate in ownership.ts must pass: the target
// has to serve a matching token at /.well-known/second-click.txt, or the run
// refuses. Reset mail is caught locally by the target and the token is read
// back through the adapter; nothing is emailed and nothing leaves the machine.

import {
  judgeLinkReuse,
  judgeOldLink,
  judgeExistenceControlled,
  tally,
  sortByExposure,
  type Finding,
  type Tally,
} from "./findings.ts";
import { checkGate, TOKEN_PATH } from "./ownership.ts";

export interface ForgotResult {
  status: number;
  bodyText: string;
  ms: number;
  // The reset token read from the locally caught mail, or null if none.
  token: string | null;
}

// One adapter per target. Each method is one real request to the running app.
export interface TargetAdapter {
  name: string;
  origin: string; // e.g. http://127.0.0.1:4951
  signup(email: string, password: string): Promise<void>;
  // wantsMail is false when only the answer matters, so there is no mail to wait for.
  forgot(email: string, wantsMail?: boolean): Promise<ForgotResult>;
  // Set a new password through a reset token. Errors are swallowed by the
  // caller's login check: what proves a dead link is a later login, not a 200.
  reset(token: string, newPassword: string): Promise<void>;
  login(email: string, password: string): Promise<boolean>;
}

export interface LogLine {
  check: Finding["check"] | "setup" | "gate";
  text: string;
}

export interface HttpRunResult {
  target: string;
  origin: string;
  gate: { allowed: boolean; reason: string };
  findings: Finding[];
  tally: Tally;
  log: LogLine[];
}

// Fetch the token the target serves for the ownership gate, or null if missing.
async function fetchOwnershipBody(origin: string): Promise<string | null> {
  try {
    const res = await fetch(origin + TOKEN_PATH, { redirect: "manual" });
    if (!res.ok) return null;
    return (await res.text()).trim();
  } catch {
    return null;
  }
}

// tag goes into the test addresses, so an app that keeps its accounts between
// runs gets new ones each time.
export async function runHttp(adapter: TargetAdapter, tag = ""): Promise<HttpRunResult> {
  const log: LogLine[] = [];
  const say = (check: LogLine["check"], text: string) => log.push({ check, text });

  const served = await fetchOwnershipBody(adapter.origin);
  const gate = checkGate({ origin: adapter.origin, served });
  say("gate", gate.reason);
  if (!gate.allowed) {
    return { target: adapter.name, origin: adapter.origin, gate, findings: [], tally: tally([]), log };
  }

  // Distinct addresses per check so one running server stays isolated without
  // a restart. Each is signed up fresh on the target.
  const REUSE = `reuse${tag}@sc.test`;
  const OLD = `oldlink${tag}@sc.test`;
  const KNOWN = `known${tag}@sc.test`;
  const UNKNOWN = `no-such-user${tag}@sc.test`;
  const STRANGER = `nobody-here${tag}@sc.test`;

  const findings: Finding[] = [];

  // Check 1: the same link used again.
  {
    await adapter.signup(REUSE, "start-password");
    say("setup", "signed up a test account on the target");
    const f = await adapter.forgot(REUSE);
    say("link-reuse", f.token ? "reset mail received" : "no reset token was caught");
    const uses = [] as { password: string; loggedIn: boolean }[];
    if (f.token) {
      await adapter.reset(f.token, "second-password");
      const first = await adapter.login(REUSE, "second-password");
      uses.push({ password: "second-password", loggedIn: first });
      say("link-reuse", "link used, password changed");
      await adapter.reset(f.token, "third-password");
      const again = await adapter.login(REUSE, "third-password");
      uses.push({ password: "third-password", loggedIn: again });
      say("link-reuse", "same link used again");
      if (again) say("link-reuse", "logged in with the second password set on the reused link");
    }
    const finding = judgeLinkReuse({ mailArrived: !!f.token, uses });
    say("link-reuse", verdictLine(finding));
    findings.push(finding);
  }

  // Check 2: an old link used after a newer one was sent.
  {
    await adapter.signup(OLD, "start-password");
    const old = await adapter.forgot(OLD); // link 1
    say("old-link-after-new", old.token ? "reset mail received (first link)" : "no reset token was caught");
    await adapter.forgot(OLD); // link 2, newer
    say("old-link-after-new", "a newer reset was requested");
    let loggedIn = false;
    if (old.token) {
      await adapter.reset(old.token, "old-link-password");
      loggedIn = await adapter.login(OLD, "old-link-password");
      say("old-link-after-new", "the old link was used after the newer one");
      if (loggedIn) say("old-link-after-new", "logged in with a password set through the old link");
    }
    const finding = judgeOldLink({
      mailArrived: !!old.token,
      newerLinkRequested: true,
      oldLinkUse: { password: "old-link-password", loggedIn },
    });
    say("old-link-after-new", verdictLine(finding));
    findings.push(finding);
  }

  // Check 3: a page that reveals which emails have accounts.
  {
    await adapter.signup(KNOWN, "start-password");
    const known = await adapter.forgot(KNOWN, false);
    const unknown = await adapter.forgot(UNKNOWN, false);
    const stranger = await adapter.forgot(STRANGER, false);
    say("account-existence", "asked the forgot page about a known address and two unknown ones");
    const finding = judgeExistenceControlled({ known, unknown, stranger });
    say("account-existence", verdictLine(finding));
    findings.push(finding);
  }

  const sorted = sortByExposure(findings);
  return { target: adapter.name, origin: adapter.origin, gate, findings: sorted, tally: tally(sorted), log };
}

function verdictLine(f: Finding): string {
  if (f.verdict === "proven") return `PROVEN, attacker needs ${f.attackerNeeds}`;
  if (f.verdict === "dropped") return `DROPPED, ${f.because}`;
  return `NOT TESTED, ${f.because}`;
}
