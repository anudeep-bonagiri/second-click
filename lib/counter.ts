// The practice counter: the same three checks as runCore, taken one step at a
// time so the screen can make each request when a ticket is tapped and show
// the answer that came back. Every reset link is a real token issued by the
// in-memory practice app. The verdicts come from the same proven rule in
// findings.ts. No email provider is used on this path.

import { createHash, randomBytes } from "node:crypto";
import {
  judgeLinkReuse,
  judgeOldLink,
  judgeExistence,
  tally,
  sortByExposure,
  verdictLine,
  type Finding,
  type Tally,
  type LoginAttempt,
  type ResponseShape,
} from "./findings";
import { PracticeApp, type Flaws } from "./practiceApp";
import type { LogLine } from "./runCore";

export const KNOWN = "proven.user@example.com";
export const UNKNOWN = "no.such.user@example.com";

export type TicketId = "reuse" | "old" | "newer";

export interface Ticket {
  id: TicketId;
  check: "link-reuse" | "old-link-after-new";
  // First and last four characters of the real token.
  serial: string;
  email: string;
  issuedAt: string;
}

// One use of a link: what the practice app answered to the reset, and whether
// a login with the password set through it then succeeded.
export interface Punch {
  ticket: TicketId;
  use: number;
  resetStatus: number;
  loggedIn: boolean;
  // True when this use should have been refused and the login still worked.
  wrong: boolean;
}

export interface Enquiry {
  known: { email: string; status: number; bodyText: string };
  unknown: { email: string; status: number; bodyText: string };
}

export interface Snapshot {
  flaws: Flaws;
  tickets: Ticket[];
  punches: Punch[];
  enquiry: Enquiry | null;
  findings: Finding[];
  tally: Tally;
  log: LogLine[];
}

export function serialOf(token: string): string {
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}

export class Counter {
  private reuseApp: PracticeApp;
  private oldApp: PracticeApp;
  private askApp: PracticeApp;
  private tokens: Record<TicketId, string>;
  private tickets: Ticket[];
  private punches: Punch[] = [];
  private reuseUses: LoginAttempt[] = [];
  private enquiry: Enquiry | null = null;
  private found = new Map<Finding["check"], Finding>();
  private log: LogLine[] = [];
  private newerLinkUse: LoginAttempt;

  constructor(private flaws: Flaws, seed = randomBytes(12).toString("hex"), issuedAt = new Date().toISOString()) {
    let n = 0;
    const token = () => createHash("sha256").update(`${seed}:${n++}`).digest("hex").slice(0, 32);
    this.reuseApp = new PracticeApp(flaws, token);
    this.oldApp = new PracticeApp(flaws, token);
    this.askApp = new PracticeApp(flaws, token);
    for (const app of [this.reuseApp, this.oldApp, this.askApp]) app.signup(KNOWN, "start-password");
    this.say("setup", "signed up a test account on the practice app");

    const reuse = this.reuseApp.forgot(KNOWN).token!;
    const old = this.oldApp.forgot(KNOWN).token!;
    const newer = this.oldApp.forgot(KNOWN).token!;
    this.tokens = { reuse, old, newer };
    const now = issuedAt;
    this.tickets = [
      { id: "reuse", check: "link-reuse", serial: serialOf(reuse), email: KNOWN, issuedAt: now },
      { id: "old", check: "old-link-after-new", serial: serialOf(old), email: KNOWN, issuedAt: now },
      { id: "newer", check: "old-link-after-new", serial: serialOf(newer), email: KNOWN, issuedAt: now },
    ];
    this.say("link-reuse", `practice app issued reset link ${serialOf(reuse)}`);
    this.say("old-link-after-new", `practice app issued reset link ${serialOf(old)}, then a newer one, ${serialOf(newer)}`);
    // The newer link is used first, as a person would. The older one should be dead after that.
    const password = "newer-link-password";
    const r = this.oldApp.reset(newer, password);
    this.newerLinkUse = { password, loggedIn: this.oldApp.login(KNOWN, password).loggedIn };
    this.punches.push({ ticket: "newer", use: 1, resetStatus: r.status, loggedIn: this.newerLinkUse.loggedIn, wrong: false });
    this.say("old-link-after-new", "the newer link was used, password changed");
  }

  // Use a link: set a new password through it, then try to log in with that
  // password. Returns null when that ticket has no use left to try.
  punch(id: TicketId): Punch | null {
    if (id === "reuse") {
      const use = this.reuseUses.length + 1;
      if (use > 2) return null;
      const password = use === 1 ? "second-password" : "third-password";
      const r = this.reuseApp.reset(this.tokens.reuse, password);
      const loggedIn = this.reuseApp.login(KNOWN, password).loggedIn;
      this.reuseUses.push({ password, loggedIn });
      const p: Punch = { ticket: id, use, resetStatus: r.status, loggedIn, wrong: use > 1 && loggedIn };
      this.punches.push(p);
      if (use === 1) {
        this.say("link-reuse", loggedIn ? "link used, password changed" : `first use refused, status ${r.status}`);
      } else {
        this.say("link-reuse", "same link used again");
        this.say(
          "link-reuse",
          loggedIn ? "logged in with second password" : `second use refused, status ${r.status}, no login`,
        );
        this.judge(judgeLinkReuse({ mailArrived: true, uses: this.reuseUses }));
      }
      return p;
    }
    if (id === "old") {
      if (this.punches.some((p) => p.ticket === "old")) return null;
      const password = "old-link-password";
      const r = this.oldApp.reset(this.tokens.old, password);
      const loggedIn = this.oldApp.login(KNOWN, password).loggedIn;
      const p: Punch = { ticket: id, use: 1, resetStatus: r.status, loggedIn, wrong: loggedIn };
      this.punches.push(p);
      this.say("old-link-after-new", "the older link was used after the newer one");
      this.say(
        "old-link-after-new",
        loggedIn ? "logged in with a password set through the older link" : `older link refused, status ${r.status}, no login`,
      );
      this.judge(
        judgeOldLink({ mailArrived: true, newerLink: "sent", newerLinkUse: this.newerLinkUse, oldLinkUse: { password, loggedIn } }),
      );
      return p;
    }
    return null;
  }

  // Ask the forgot page about an address with an account and one without.
  ask(): Enquiry {
    if (this.enquiry) return this.enquiry;
    const timed = (email: string): ResponseShape => {
      const t0 = Date.now();
      const r = this.askApp.forgot(email);
      return { status: r.status, bodyText: r.bodyText, ms: Date.now() - t0 || 1 };
    };
    const known = timed(KNOWN);
    const unknown = timed(UNKNOWN);
    this.enquiry = {
      known: { email: KNOWN, status: known.status, bodyText: known.bodyText },
      unknown: { email: UNKNOWN, status: unknown.status, bodyText: unknown.bodyText },
    };
    this.say("account-existence", "asked the forgot page about a known and an unknown address");
    this.judge(judgeExistence({ known, unknown }));
    return this.enquiry;
  }

  // Ask the forgot page about one address the visitor typed. The address and
  // the answer go back to the screen and are not kept or logged here, and this
  // never changes a verdict: the finding is judged on the two fixed addresses.
  probe(email: string): { email: string; status: number; bodyText: string } {
    const r = this.askApp.forgot(email);
    this.say("account-existence", "asked the forgot page about an address typed on the page");
    return { email, status: r.status, bodyText: r.bodyText };
  }

  snapshot(): Snapshot {
    const findings = sortByExposure([...this.found.values()]);
    return {
      flaws: this.flaws,
      tickets: this.tickets,
      punches: this.punches,
      enquiry: this.enquiry,
      findings,
      tally: tally(findings),
      log: this.log,
    };
  }

  private judge(f: Finding) {
    this.found.set(f.check, f);
    this.say(f.check, verdictLine(f));
  }

  private say(check: LogLine["check"], text: string) {
    this.log.push({ check, text });
  }
}

// The page is served by several short-lived servers that share no memory, so a
// counter cannot wait in one of them for the next push. The visitor's page
// carries the run instead: the seed its links came from, which faults were on,
// and the steps taken. Each request sets the practice app up again, takes those
// steps again and then the new one. Every answer is still what the practice app
// returned. A run that cannot be read is reported as gone.
export type Step = "reuse" | "old" | "ask" | "probe";
const STEPS: Step[] = ["reuse", "old", "ask", "probe"];
const MAX_STEPS = 60;

interface Run {
  seed: string;
  at: string;
  flaws: [boolean, boolean, boolean];
  steps: Step[];
}

const pack = (r: Run) => Buffer.from(JSON.stringify(r)).toString("base64url");

export function openCounter(flaws: Flaws): { id: string; run: string; counter: Counter } {
  const seed = randomBytes(12).toString("hex");
  const at = new Date().toISOString();
  const run = pack({ seed, at, flaws: [flaws.allowLinkReuse, flaws.allowOldLinkAfterNew, flaws.discloseAccountExistence], steps: [] });
  return { id: seed, run, counter: new Counter(flaws, seed, at) };
}

// The counter as it stood after the steps in the run. next() records one more.
export function resumeCounter(run: string): { id: string; counter: Counter; next: (step: Step) => string } | null {
  let r: Run;
  try {
    if (run.length > 4000) return null;
    r = JSON.parse(Buffer.from(run, "base64url").toString("utf8"));
    if (!/^[0-9a-f]{24}$/.test(r.seed) || Number.isNaN(Date.parse(r.at))) return null;
    if (!Array.isArray(r.flaws) || r.flaws.length !== 3 || r.flaws.some((f) => typeof f !== "boolean")) return null;
    if (!Array.isArray(r.steps) || r.steps.length > MAX_STEPS || r.steps.some((x) => !STEPS.includes(x))) return null;
  } catch {
    return null;
  }
  const [allowLinkReuse, allowOldLinkAfterNew, discloseAccountExistence] = r.flaws;
  const counter = new Counter({ allowLinkReuse, allowOldLinkAfterNew, discloseAccountExistence }, r.seed, new Date(r.at).toISOString());
  for (const x of r.steps) {
    if (x === "ask") counter.ask();
    else if (x === "probe") counter.probe(KNOWN);
    else counter.punch(x);
  }
  return { id: r.seed, counter, next: (step) => pack({ ...r, steps: [...r.steps, step].slice(0, MAX_STEPS) }) };
}
