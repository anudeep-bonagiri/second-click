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
}

export interface OldLinkObservations {
  mailArrived: boolean;
  newerLinkRequested: boolean; // a second reset was requested after the first
  // The login attempt made with the password set through the OLD link.
  oldLinkUse: LoginAttempt;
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
  "old-link-after-new": "one old link, captured before a newer reset was sent",
  "account-existence": "nothing",
};

// A dead-link finding is PROVEN only when a login succeeded with a password set
// through a link that should no longer work. Anything short of that login is
// DROPPED, never counted.
export function judgeLinkReuse(o: LinkReuseObservations): Finding {
  if (!o.mailArrived) {
    return not(o, "link-reuse", "mail never arrived, so the link was never tested");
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
    return not(o, "link-reuse", "the link was only used once, so reuse was not tested");
  }
  return {
    check: "link-reuse",
    verdict: "dropped",
    attackerNeeds: NEEDS["link-reuse"],
    because: "the link was used again but no later login succeeded, so reuse is not proven",
  };
}

export function judgeOldLink(o: OldLinkObservations): Finding {
  if (!o.mailArrived) {
    return notOld(o, "mail never arrived, so the old link was never tested");
  }
  if (!o.newerLinkRequested) {
    return notOld(o, "no newer reset was requested, so this path was not tested");
  }
  if (o.oldLinkUse.loggedIn) {
    return {
      check: "old-link-after-new",
      verdict: "proven",
      attackerNeeds: NEEDS["old-link-after-new"],
      because: "a newer reset was sent, yet a login succeeded with a password set through the old link",
    };
  }
  return {
    check: "old-link-after-new",
    verdict: "dropped",
    attackerNeeds: NEEDS["old-link-after-new"],
    because: "the old link did not produce a working login after a newer reset was sent",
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
// nothing. An app that has started refusing requests shows nothing either.
export function judgeExistenceControlled(o: ExistenceObservations & { stranger: ResponseShape }): Finding {
  const untested = (because: string): Finding => ({
    check: "account-existence",
    verdict: "not-tested",
    attackerNeeds: NEEDS["account-existence"],
    because,
  });
  if ([o.known, o.unknown, o.stranger].some((r) => r.status === 429)) {
    return untested("the app limited how often it can be asked (status 429)");
  }
  if (judgeExistence({ known: o.stranger, unknown: o.unknown }).verdict === "proven") {
    return untested("two addresses with no account also got different answers, so the difference shows nothing");
  }
  return judgeExistence(o);
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function not(o: LinkReuseObservations, check: CheckId, because: string): Finding {
  return { check, verdict: "not-tested", attackerNeeds: NEEDS[check], because };
}
function notOld(_o: OldLinkObservations, because: string): Finding {
  return { check: "old-link-after-new", verdict: "not-tested", attackerNeeds: NEEDS["old-link-after-new"], because };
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
