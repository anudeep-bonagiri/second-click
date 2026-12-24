// The proven rule and the finding model for Second Click.
//
// This tool tests password reset flows on an app you own, after you have
// placed an ownership token file on it. These are pure functions: given the
// observations a run collected, they decide what was proven and what was
// dropped. They hold no secrets and reach no network.

export type CheckId =
  | "link-reuse" // the same reset link used more than once
  | "old-link-after-new" // an old link used after a newer one was sent
  | "account-existence"; // a page reveals which emails have accounts

export type Verdict = "proven" | "dropped" | "not-tested";

// What a run recorded while walking the reset flow. Every field is an
// observed fact, not an assumption. `login` fields are the ground truth the
// proven rule turns on: did a login actually succeed with this password?
export interface LoginAttempt {
  // The password that was set through the link under test.
  password: string;
  // Did a real login with that password succeed, following redirects to a
  // signed-in page? This is the only thing that proves a dead link still works.
  loggedIn: boolean;
}

export interface LinkReuseObservations {
  mailArrived: boolean; // the reset mail came back through the wait call
  // One entry per time the same link was used, in order. The first use is the
  // legitimate one; every later use should have been refused.
  uses: LoginAttempt[];
  // After the last use, does the first use's password still log in? When neither
  // password works, the run cannot tell a refused link from a broken login.
  stillIn?: boolean;
}

export interface OldLinkObservations {
  mailArrived: boolean;
  // What came back when a second reset was asked for. An app may send one mail a
  // minute ("none") or send the same unused link again ("same"). Neither is a
  // hole, and in both cases there is no older link to try.
  newerLink: "sent" | "none" | "same";
  // The newer link is used first, as a person would. Then the older one is tried.
  newerLinkUse: LoginAttempt;
  // The login attempt made with the password set through the OLD link.
  oldLinkUse: LoginAttempt;
  stillIn?: boolean; // the newer link's password still logs in afterwards
}

export interface ExistenceObservations {
  // The forgot-password response for an address that has an account.
  known: ResponseShape;
  // The same request for an address that has no account.
  unknown: ResponseShape;
}

export interface ResponseShape {
  status: number;
  bodyText: string;
  // Round-trip time in milliseconds, for timing disclosure.
  ms: number;
}

export interface Finding {
  check: CheckId;
  verdict: Verdict;
  // One plain line: what an attacker would need before this bites.
  attackerNeeds: string;
  // Why the verdict is what it is, in plain words, from the observations.
  because: string;
}

const NEEDS: Record<CheckId, string> = {
  "link-reuse": "one old link",
  "old-link-after-new": "one old link, from before the newer one",
  "account-existence": "nothing",
};

// A dead-link finding is PROVEN only when a login succeeded with a password set
// through a link that should no longer work. Anything short of that login is
// DROPPED, never counted.
export function judgeLinkReuse(o: LinkReuseObservations): Finding {
  if (!o.mailArrived) {
    return untested("link-reuse", "mail never arrived, so the link was never tested");
  }
  if (o.uses[0] && !o.uses[0].loggedIn) {
    return untested("link-reuse", "the link did not set a working password the first time, so a second use shows nothing. Check reset in your file");
  }
  // Uses after the first are the reuse. A proven reuse needs a later use whose
  // password actually logged in.
  const reuse = o.uses.slice(1);
  const provenUse = reuse.find((u) => u.loggedIn);
  if (provenUse) {
    return {
      check: "link-reuse",
      verdict: "proven",
      attackerNeeds: NEEDS["link-reuse"],
      because: `the same link was used ${o.uses.length} times and a login succeeded with a password set on a later use`,
    };
  }
  if (reuse.length === 0) {
    return untested("link-reuse", "the link was only used once, so reuse was not tested");
  }
  if (o.stillIn === false) {
    return untested("link-reuse", "after the second use no password logged in, so it is not clear what happened");
  }
  return {
    check: "link-reuse",
    verdict: "dropped",
    attackerNeeds: NEEDS["link-reuse"],
    because: "the second use set no working password",
  };
}

export function judgeOldLink(o: OldLinkObservations): Finding {
  if (!o.mailArrived) {
    return untested("old-link-after-new", "mail never arrived, so the old link was never tested");
  }
  if (o.newerLink === "none") {
    return untested("old-link-after-new", "no second mail came, so there was no older link to try");
  }
  if (o.newerLink === "same") {
    return untested("old-link-after-new", "the app sent the same link again, so there was no older link to try");
  }
  if (!o.newerLinkUse.loggedIn) {
    return untested("old-link-after-new", "the newer link did not set a working password, so trying the older one shows nothing. Check reset in your file");
  }
  if (o.oldLinkUse.loggedIn) {
    return {
      check: "old-link-after-new",
      verdict: "proven",
      attackerNeeds: NEEDS["old-link-after-new"],
      because: "the newer link had been used, and a login still succeeded with a password set through the older one",
    };
  }
  if (o.stillIn === false) {
    return untested("old-link-after-new", "after the older link was tried no password logged in, so it is not clear what happened");
  }
  return {
    check: "old-link-after-new",
    verdict: "dropped",
    attackerNeeds: NEEDS["old-link-after-new"],
    because: "once the newer link was used, the older one set no working password",
  };
}

// The existence leak needs nothing from an attacker, so it sorts to the top.
// It is proven when the app answers a known and an unknown address differently
// enough to tell them apart: a different status, a different message, or a
// timing gap wide enough to read.
export function judgeExistence(o: ExistenceObservations): Finding {
  const statusDiffers = o.known.status !== o.unknown.status;
  const bodyDiffers = normalize(o.known.bodyText) !== normalize(o.unknown.bodyText);
  const timingGap = Math.abs(o.known.ms - o.unknown.ms);
  const timingDiffers = timingGap >= 500;
  if (statusDiffers || bodyDiffers || timingDiffers) {
    const reasons: string[] = [];
    if (statusDiffers) reasons.push(`status ${o.known.status} vs ${o.unknown.status}`);
    if (bodyDiffers) reasons.push("a different message");
    if (timingDiffers) reasons.push(`a ${timingGap} ms timing gap`);
    return {
      check: "account-existence",
      verdict: "proven",
      attackerNeeds: NEEDS["account-existence"],
      because: `a known and an unknown address get ${reasons.join(", ")}`,
    };
  }
  return {
    check: "account-existence",
    verdict: "dropped",
    attackerNeeds: NEEDS["account-existence"],
    because: "a known and an unknown address get the same answer, so no account is disclosed",
  };
}

// The same check with a control, for an app this tool has never seen. A second
// address without an account is asked too. Two strangers must get the same
// answer; if they do not, the page changes every time and the comparison shows
// nothing. The known address is asked again at the end and must still get its
// first answer: an app that has started refusing requests, with any status,
// shows nothing either.
export function judgeExistenceControlled(o: ExistenceObservations & { stranger: ResponseShape; knownAgain: ResponseShape }): Finding {
  const all = [o.known, o.unknown, o.stranger, o.knownAgain];
  if (all.some((r) => r.status === 429)) {
    return untested("account-existence", "the app limited how often it can be asked (status 429)");
  }
  const broken = all.find((r) => r.status >= 500);
  if (broken) return untested("account-existence", `the forgot page failed with status ${broken.status}`);
  if (!sameAnswer(o.known, o.knownAgain)) {
    return untested("account-existence", "the same address got a different answer when asked again, so the difference shows nothing");
  }
  if (!sameAnswer(o.stranger, o.unknown)) {
    return untested("account-existence", "two addresses with no account also got different answers, so the difference shows nothing");
  }
  // One slow answer proves nothing. The gap has to be there for both times each side was asked.
  const gap = (slow: ResponseShape[], fast: ResponseShape[]) => Math.min(...slow.map((r) => r.ms)) - Math.max(...fast.map((r) => r.ms));
  const [known, unknown] = [[o.known, o.knownAgain], [o.unknown, o.stranger]];
  const ms = Math.max(0, gap(known, unknown), gap(unknown, known));
  return judgeExistence({ known: { ...o.known, ms }, unknown: { ...o.unknown, ms: 0 } });
}

const sameAnswer = (a: ResponseShape, b: ResponseShape) => a.status === b.status && normalize(a.bodyText) === normalize(b.bodyText);

// What a verdict is called on a screen. "Dropped" is the rule's own word for it.
export const SAY: Record<Verdict, string> = { proven: "proven", dropped: "no hole found", "not-tested": "not tested" };

export function verdictLine(f: Finding): string {
  return f.verdict === "proven" ? `PROVEN, attacker needs ${f.attackerNeeds}` : `${SAY[f.verdict].toUpperCase()}, ${f.because}`;
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export function untested(check: CheckId, because: string): Finding {
  return { check, verdict: "not-tested", attackerNeeds: NEEDS[check], because };
}

// The top-line numbers for the report. Not-tested never counts as tried.
export interface Tally {
  tried: number;
  proven: number;
  dropped: number;
  notTested: number;
}

export function tally(findings: Finding[]): Tally {
  const t: Tally = { tried: 0, proven: 0, dropped: 0, notTested: 0 };
  for (const f of findings) {
    if (f.verdict === "proven") t.proven++;
    else if (f.verdict === "dropped") t.dropped++;
    else t.notTested++;
  }
  t.tried = t.proven + t.dropped;
  return t;
}

// Findings sort by what an attacker needs first: nothing before something.
export function sortByExposure(findings: Finding[]): Finding[] {
  const rank = (f: Finding) => (f.attackerNeeds === "nothing" ? 0 : 1);
  return [...findings].sort((a, b) => rank(a) - rank(b));
}
