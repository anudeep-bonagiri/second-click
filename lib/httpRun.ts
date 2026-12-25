// The same three checks as runCore, driven over real HTTP against a target app
// you own. runCore walks the in-memory practice app; this walks a real server
// through a small adapter per target that knows its URLs and field names. The
// verdict still comes from the unchanged rule in findings.ts, so a run against
// a real library and a run against the practice app are judged the same way.
//
// Before any check, the ownership gate in ownership.ts must pass: the target
// has to serve a matching token at /.well-known/second-click.txt, or the run
// refuses. The adapter reads the reset mail: from a file or Mailpit on this
// computer, or from the Agentboxd inboxes made for the run.

import {
  judgeLinkReuse,
  judgeOldLink,
  judgeExistenceControlled,
  tally,
  sortByExposure,
  untested,
  verdictLine,
  type CheckId,
  type Finding,
  type Tally,
} from "./findings.ts";
import { checkGate, TOKEN_PATH } from "./ownership.ts";

export interface ForgotResult {
  status: number;
  bodyText: string;
  ms: number;
  // The reset token read from the mail, or null if none.
  token: string | null;
  // Why there is no token, when more is known than that no mail came.
  noMail?: string;
}

// One adapter per target. Each method is one real request to the running app.
export interface TargetAdapter {
  name: string;
  origin: string; // e.g. http://127.0.0.1:4951
  // The real address for a test account, when the run has inboxes of its own.
  address?(name: string): string;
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

// Long, with both cases, a digit and a sign, so an app with password rules takes them.
export const PASSWORDS = { start: "Sc-start-4821-Kq", first: "Sc-first-5937-Wm", second: "Sc-second-6148-Zt", wrong: "Sc-wrong-7253-Hb" };

export const CHECKS: CheckId[] = ["link-reuse", "old-link-after-new", "account-existence"];

// The test accounts each check needs, on top of "control" for the login check.
export const ACCOUNTS: Record<CheckId, string[]> = {
  "link-reuse": ["reuse"],
  "old-link-after-new": ["oldlink"],
  "account-existence": ["known", "no-such-user", "nobody-here"],
};

// .test is reserved and reaches nobody, so an address with no inbox behind it
// can never be someone else's.
export const testAddress = (adapter: TargetAdapter, name: string, tag: string) => adapter.address?.(name) ?? `${name}${tag}@sc.test`;

// tag goes into the test addresses, so an app that keeps its accounts between
// runs gets new ones each time. only lists the checks to run. A check that is
// not on it makes no request and has no finding.
export async function runHttp(adapter: TargetAdapter, tag = "", only: CheckId[] = CHECKS): Promise<HttpRunResult> {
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
  const at = (check: CheckId) => (only.includes(check) ? ACCOUNTS[check].map((name) => testAddress(adapter, name, tag)) : []);
  const [REUSE] = at("link-reuse");
  const [OLD] = at("old-link-after-new");
  const [KNOWN, UNKNOWN, STRANGER] = at("account-existence");

  const findings: Finding[] = [];
  const add = (f: Finding) => {
    say(f.check, verdictLine(f));
    findings.push(f);
  };
  const NO_ACCOUNT = "the test account could not be signed up and logged in";
  // Every check starts from an account that exists. A sign-up that failed quietly
  // would make every later answer look like a refusal.
  const account = async (email: string): Promise<boolean> => {
    await adapter.signup(email, PASSWORDS.start);
    const ok = await adapter.login(email, PASSWORDS.start);
    say("setup", ok ? "signed up a test account and logged in" : NO_ACCOUNT);
    return ok;
  };
  // Set a password through a link, then see whether it logs in.
  const use = async (email: string, token: string, password: string) => {
    await adapter.reset(token, password);
    return { password, loggedIn: await adapter.login(email, password) };
  };

  // Check 1: the same link used again.
  if (!only.includes("link-reuse")) {
    // not asked for
  } else if (!(await account(REUSE))) add(untested("link-reuse", NO_ACCOUNT));
  else {
    const f = await adapter.forgot(REUSE);
    say("link-reuse", f.token ? "reset mail received" : "no reset token was caught");
    const uses = [] as { password: string; loggedIn: boolean }[];
    let stillIn: boolean | undefined;
    if (f.token) {
      uses.push(await use(REUSE, f.token, PASSWORDS.first));
      say("link-reuse", uses[0].loggedIn ? "link used, password changed" : "link used, but the new password did not log in");
      if (uses[0].loggedIn) {
        uses.push(await use(REUSE, f.token, PASSWORDS.second));
        say("link-reuse", "same link used again");
        if (uses[1].loggedIn) say("link-reuse", "logged in with the second password set on the reused link");
        else stillIn = await adapter.login(REUSE, PASSWORDS.first);
      }
    }
    add(f.noMail ? untested("link-reuse", `${f.noMail}, so the link was never tested`) : judgeLinkReuse({ mailArrived: !!f.token, uses, stillIn }));
  }

  // Check 2: an older link, after the newer one has been used.
  if (!only.includes("old-link-after-new")) {
    // not asked for
  } else if (!(await account(OLD))) add(untested("old-link-after-new", NO_ACCOUNT));
  else {
    const old = await adapter.forgot(OLD);
    say("old-link-after-new", old.token ? "reset mail received (first link)" : "no reset token was caught");
    const newer = old.token ? await adapter.forgot(OLD) : null;
    const newerLink = !newer?.token ? "none" : newer.token === old.token ? "same" : "sent";
    if (newer) say("old-link-after-new", { none: "no second mail came", same: "the second mail held the same link", sent: "a newer link arrived" }[newerLink]);
    let newerLinkUse = { password: PASSWORDS.first, loggedIn: false };
    let oldLinkUse = { password: PASSWORDS.second, loggedIn: false };
    let stillIn: boolean | undefined;
    if (old.token && newer?.token && newerLink === "sent") {
      newerLinkUse = await use(OLD, newer.token, PASSWORDS.first);
      say("old-link-after-new", newerLinkUse.loggedIn ? "the newer link was used, password changed" : "the newer link was used, but the new password did not log in");
      if (newerLinkUse.loggedIn) {
        oldLinkUse = await use(OLD, old.token, PASSWORDS.second);
        say("old-link-after-new", "the older link was used after that");
        if (oldLinkUse.loggedIn) say("old-link-after-new", "logged in with a password set through the older link");
        else stillIn = await adapter.login(OLD, PASSWORDS.first);
      }
    }
    const noMail = old.noMail ?? newer?.noMail;
    add(noMail ? untested("old-link-after-new", `${noMail}, so the old link was never tested`) : judgeOldLink({ mailArrived: !!old.token, newerLink, newerLinkUse, oldLinkUse, stillIn }));
  }

  // Check 3: a page that reveals which emails have accounts.
  if (!only.includes("account-existence")) {
    // not asked for
  } else if (!(await account(KNOWN))) add(untested("account-existence", NO_ACCOUNT));
  else {
    const known = await adapter.forgot(KNOWN, false);
    const unknown = await adapter.forgot(UNKNOWN, false);
    const stranger = await adapter.forgot(STRANGER, false);
    const knownAgain = await adapter.forgot(KNOWN, false);
    say("account-existence", "asked the forgot page about a known address, two unknown ones, and the known one again");
    add(judgeExistenceControlled({ known, unknown, stranger, knownAgain }));
  }

  const sorted = sortByExposure(findings);
  return { target: adapter.name, origin: adapter.origin, gate, findings: sorted, tally: tally(sorted), log };
}
