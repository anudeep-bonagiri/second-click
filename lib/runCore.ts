// The replay checks. Plain code drives the reset flow of a target you own,
// records what it observed, and the proven rule in findings.ts decides each
// verdict. The same steps run every time, so results repeat and every row can
// show the exact move it made.
//
// Here the target is the in-memory practice app, so the full loop runs with no
// email provider. Against a real app the sign-up and the reset link arrive
// through an Agentboxd inbox and its wait call; that path is not wired yet and
// the screen says so. The judging logic below does not change between the two.

import {
  judgeLinkReuse,
  judgeOldLink,
  judgeExistence,
  tally,
  sortByExposure,
  type Finding,
  type Tally,
} from "./findings";
import { PracticeApp, type Flaws } from "./practiceApp";

export interface LogLine {
  check: Finding["check"] | "setup";
  text: string;
}

export interface RunResult {
  findings: Finding[];
  tally: Tally;
  log: LogLine[];
}

const KNOWN = "proven.user@homingbox.net";
const UNKNOWN = "no.such.user@homingbox.net";

export function runCore(flaws: Flaws): RunResult {
  const log: LogLine[] = [];
  const say = (check: LogLine["check"], text: string) => log.push({ check, text });

  const app = new PracticeApp(flaws);
  app.signup(KNOWN, "start-password");
  say("setup", "signed up a test account on the target");

  const findings: Finding[] = [];

  // Check 1: the same link used again.
  {
    const f = app.forgot(KNOWN);
    say("link-reuse", "reset mail received");
    const uses = [] as { password: string; loggedIn: boolean }[];
    if (f.token) {
      app.reset(f.token, "second-password");
      const first = app.login(KNOWN, "second-password").loggedIn;
      uses.push({ password: "second-password", loggedIn: first });
      say("link-reuse", "link used, password changed");
      // Use the SAME link again with a different password.
      app.reset(f.token, "third-password");
      const again = app.login(KNOWN, "third-password").loggedIn;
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
    const app2 = new PracticeApp(flaws);
    app2.signup(KNOWN, "start-password");
    const old = app2.forgot(KNOWN); // link 1
    say("old-link-after-new", "reset mail received (first link)");
    app2.forgot(KNOWN); // link 2, newer
    say("old-link-after-new", "a newer reset was requested");
    let loggedIn = false;
    if (old.token) {
      app2.reset(old.token, "old-link-password");
      loggedIn = app2.login(KNOWN, "old-link-password").loggedIn;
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
    const app3 = new PracticeApp(flaws);
    app3.signup(KNOWN, "start-password");
    const k0 = Date.now();
    const known = app3.forgot(KNOWN);
    const kms = Date.now() - k0 || 1;
    const u0 = Date.now();
    const unknown = app3.forgot(UNKNOWN);
    const ums = Date.now() - u0 || 1;
    say("account-existence", "asked the forgot page about a known and an unknown address");
    const finding = judgeExistence({
      known: { status: known.status, bodyText: known.bodyText, ms: kms },
      unknown: { status: unknown.status, bodyText: unknown.bodyText, ms: ums },
    });
    say("account-existence", verdictLine(finding));
    findings.push(finding);
  }

  const sorted = sortByExposure(findings);
  return { findings: sorted, tally: tally(sorted), log };
}

function verdictLine(f: Finding): string {
  if (f.verdict === "proven") return `PROVEN, attacker needs ${f.attackerNeeds}`;
  if (f.verdict === "dropped") return `DROPPED, ${f.because}`;
  return `NOT TESTED, ${f.because}`;
}
