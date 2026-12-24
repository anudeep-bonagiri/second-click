import { describe, expect, it } from "vitest";
import { Counter, KNOWN, openCounter, findCounter } from "./counter";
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

  it("keeps a counter by id and reports a missing one", () => {
    const { id, counter } = openCounter(SECURE);
    expect(findCounter(id)).toBe(counter);
    expect(findCounter("nope")).toBeNull();
  });

  it("answers a typed address without changing any verdict", () => {
    const c = new Counter(ALL);
    expect(c.probe("someone@made-up.example")).toMatchObject({ status: 404 });
    expect(c.probe(KNOWN)).toMatchObject({ status: 200 });
    expect(c.snapshot().tally.tried).toBe(0);
    expect(new Counter(SECURE).probe("someone@made-up.example").status).toBe(200);
  });
});
