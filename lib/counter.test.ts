import { describe, expect, it } from "vitest";
import { Counter, KNOWN, openCounter, resumeCounter } from "./counter";
import { SECURE } from "./practiceApp";

const ALL = { allowLinkReuse: true, allowOldLinkAfterNew: true, discloseAccountExistence: true };

describe("the practice counter, one step at a time", () => {
  it("counts nothing before a ticket is punched", () => {
    const s = new Counter(ALL).snapshot();
    expect(s.tally).toMatchObject({ tried: 0, proven: 0, dropped: 0 });
    expect(s.tickets.map((t) => t.id)).toEqual(["reuse", "old", "newer"]);
    expect(s.tickets[0].serial).toMatch(/^[0-9a-f]{4}…[0-9a-f]{4}$/);
  });

  it("marks the second use wrong only when the login worked", () => {
    const c = new Counter(ALL);
    expect(c.punch("reuse")).toMatchObject({ use: 1, loggedIn: true, wrong: false });
    expect(c.snapshot().tally.tried).toBe(0);
    expect(c.punch("reuse")).toMatchObject({ use: 2, resetStatus: 200, loggedIn: true, wrong: true });
    expect(c.punch("reuse")).toBeNull();
    expect(c.punch("old")).toMatchObject({ wrong: true });
    c.ask();
    expect(c.snapshot().tally).toMatchObject({ tried: 3, proven: 3, dropped: 0 });
  });

  it("reads 0 proved on the fixed app", () => {
    const c = new Counter(SECURE);
    c.punch("reuse");
    expect(c.punch("reuse")).toMatchObject({ resetStatus: 400, loggedIn: false, wrong: false });
    expect(c.punch("old")).toMatchObject({ resetStatus: 400, wrong: false });
    const e = c.ask();
    expect(e.known.bodyText).toBe(e.unknown.bodyText);
    expect(c.snapshot().tally).toMatchObject({ tried: 3, proven: 0, dropped: 3 });
  });

  it("carries on from the run the page holds, with no shared memory", () => {
    const opened = openCounter(ALL);
    const first = resumeCounter(opened.run)!;
    expect(first.id).toBe(opened.id);
    expect(first.counter.snapshot().tickets).toEqual(opened.counter.snapshot().tickets);
    expect(first.counter.punch("reuse")).toMatchObject({ use: 1, loggedIn: true });
    const second = resumeCounter(first.next("reuse"))!;
    expect(second.counter.punch("reuse")).toMatchObject({ use: 2, loggedIn: true, wrong: true });
    const third = resumeCounter(second.next("reuse"))!;
    third.counter.punch("old");
    const fourth = resumeCounter(third.next("old"))!;
    fourth.counter.ask();
    expect(fourth.counter.snapshot().tally).toMatchObject({ tried: 3, proven: 3, dropped: 0 });
  });

  it("reports a run it cannot read as gone", () => {
    const pack = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
    const good = { seed: "a".repeat(24), at: "2026-12-24T00:00:00.000Z", flaws: [true, true, true], steps: [] as string[] };
    expect(resumeCounter(pack(good))).not.toBeNull();
    for (const bad of ["nope", "", pack({}), pack({ ...good, seed: "x" }), pack({ ...good, steps: ["drop"] }), pack({ ...good, steps: Array(61).fill("ask") }), pack({ ...good, flaws: [1, 1, 1] })])
      expect(resumeCounter(bad)).toBeNull();
  });

  it("answers a typed address without changing any verdict", () => {
    const c = new Counter(ALL);
    expect(c.probe("someone@made-up.example")).toMatchObject({ status: 404 });
    expect(c.probe(KNOWN)).toMatchObject({ status: 200 });
    expect(c.snapshot().tally.tried).toBe(0);
    expect(new Counter(SECURE).probe("someone@made-up.example").status).toBe(200);
  });
});
