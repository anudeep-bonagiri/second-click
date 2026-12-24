import { describe, expect, it } from "vitest";
import {
  judgeLinkReuse,
  judgeOldLink,
  judgeExistence,
  judgeExistenceControlled,
  tally,
  sortByExposure,
  type Finding,
} from "./findings";

describe("link reuse", () => {
  it("is proven only when a later use logs in", () => {
    const f = judgeLinkReuse({
      mailArrived: true,
      uses: [
        { password: "first", loggedIn: true },
        { password: "second", loggedIn: true },
      ],
    });
    expect(f.verdict).toBe("proven");
    expect(f.attackerNeeds).toBe("one old link");
  });

  it("is dropped when the reused link gives no working login", () => {
    const f = judgeLinkReuse({
      mailArrived: true,
      uses: [
        { password: "first", loggedIn: true },
        { password: "second", loggedIn: false },
      ],
    });
    expect(f.verdict).toBe("dropped");
  });

  it("is not tested when the first use did not work, or nothing logs in afterwards", () => {
    const [ok, no] = [true, false].map((loggedIn) => ({ password: "p", loggedIn }));
    expect(judgeLinkReuse({ mailArrived: true, uses: [no, no] }).verdict).toBe("not-tested");
    expect(judgeLinkReuse({ mailArrived: true, uses: [no, ok] }).verdict).toBe("not-tested");
    expect(judgeLinkReuse({ mailArrived: true, uses: [ok, no], stillIn: false }).verdict).toBe("not-tested");
    expect(judgeLinkReuse({ mailArrived: true, uses: [ok, no], stillIn: true }).verdict).toBe("dropped");
  });

  it("is not tested when the link was used only once", () => {
    const f = judgeLinkReuse({ mailArrived: true, uses: [{ password: "first", loggedIn: true }] });
    expect(f.verdict).toBe("not-tested");
  });

  it("is not tested when mail never arrived", () => {
    const f = judgeLinkReuse({ mailArrived: false, uses: [] });
    expect(f.verdict).toBe("not-tested");
    expect(f.because).toContain("never arrived");
  });
});

describe("old link after a newer one", () => {
  it("is proven when the old link's password logs in after a newer reset", () => {
    const f = judgeOldLink({
      mailArrived: true,
      newerLink: "sent",
      newerLinkUse: { password: "new", loggedIn: true },
      oldLinkUse: { password: "old", loggedIn: true },
    });
    expect(f.verdict).toBe("proven");
  });

  it("is dropped when the old link gives no working login", () => {
    const f = judgeOldLink({
      mailArrived: true,
      newerLink: "sent",
      newerLinkUse: { password: "new", loggedIn: true },
      oldLinkUse: { password: "old", loggedIn: false },
    });
    expect(f.verdict).toBe("dropped");
  });

  it("is not tested when the same link came again, or the newer one did not work", () => {
    const o = { mailArrived: true, oldLinkUse: { password: "old", loggedIn: true } };
    expect(judgeOldLink({ ...o, newerLink: "same", newerLinkUse: { password: "new", loggedIn: true } }).verdict).toBe("not-tested");
    expect(judgeOldLink({ ...o, newerLink: "sent", newerLinkUse: { password: "new", loggedIn: false } }).verdict).toBe("not-tested");
  });

  it("is not tested when no second link came", () => {
    const f = judgeOldLink({
      mailArrived: true,
      newerLink: "none",
      newerLinkUse: { password: "new", loggedIn: false },
      oldLinkUse: { password: "old", loggedIn: true },
    });
    expect(f.verdict).toBe("not-tested");
  });
});

describe("account existence", () => {
  it("is proven when a known and unknown address get different messages", () => {
    const f = judgeExistence({
      known: { status: 200, bodyText: "we sent you a reset email", ms: 100 },
      unknown: { status: 200, bodyText: "no account with that email", ms: 100 },
    });
    expect(f.verdict).toBe("proven");
    expect(f.attackerNeeds).toBe("nothing");
  });

  it("is proven on a wide timing gap alone", () => {
    const f = judgeExistence({
      known: { status: 200, bodyText: "ok", ms: 900 },
      unknown: { status: 200, bodyText: "ok", ms: 120 },
    });
    expect(f.verdict).toBe("proven");
    expect(f.because).toContain("ms");
  });

  it("is dropped when both addresses get the same answer", () => {
    const f = judgeExistence({
      known: { status: 200, bodyText: "If that email exists we sent a link", ms: 110 },
      unknown: { status: 200, bodyText: "if that email exists we sent a link", ms: 130 },
    });
    expect(f.verdict).toBe("dropped");
  });
});

describe("account existence on an app this tool has never seen", () => {
  const r = (status: number, bodyText = "sent", ms = 20) => ({ status, bodyText, ms });
  const same = { known: r(200), unknown: r(200), stranger: r(200), knownAgain: r(200) };

  it("is not tested once the app starts refusing, whatever status it uses", () => {
    for (const status of [429, 403, 400, 503]) {
      const no = r(status, "too many");
      expect(judgeExistenceControlled({ ...same, unknown: no, stranger: no, knownAgain: no }).verdict, String(status)).toBe("not-tested");
    }
  });

  it("needs a slow answer to be slow both times", () => {
    expect(judgeExistenceControlled({ ...same, known: r(200, "sent", 900) }).verdict).toBe("dropped");
    const f = judgeExistenceControlled({ ...same, known: r(200, "sent", 900), knownAgain: r(200, "sent", 700) });
    expect(f.verdict).toBe("proven");
    expect(f.because).toContain("680 ms");
  });

  it("still proves a real leak", () => {
    expect(judgeExistenceControlled({ ...same, unknown: r(404, "no account"), stranger: r(404, "no account") }).verdict).toBe("proven");
  });
});

describe("tally and sort", () => {
  const findings: Finding[] = [
    { check: "link-reuse", verdict: "proven", attackerNeeds: "one old link", because: "" },
    { check: "old-link-after-new", verdict: "dropped", attackerNeeds: "one old link", because: "" },
    { check: "account-existence", verdict: "proven", attackerNeeds: "nothing", because: "" },
  ];

  it("counts tried as proven plus dropped, never not-tested", () => {
    const withUntested: Finding[] = [
      ...findings,
      { check: "link-reuse", verdict: "not-tested", attackerNeeds: "one old link", because: "" },
    ];
    const t = tally(withUntested);
    expect(t).toEqual({ tried: 3, proven: 2, dropped: 1, notTested: 1 });
  });

  it("sorts findings that need nothing to the top", () => {
    const sorted = sortByExposure(findings);
    expect(sorted[0].attackerNeeds).toBe("nothing");
  });
});
