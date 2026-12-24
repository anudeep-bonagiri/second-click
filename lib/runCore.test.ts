import { describe, expect, it } from "vitest";
import { runCore } from "./runCore";
import { SECURE } from "./practiceApp";

describe("runCore against the practice app", () => {
  it("proves every flaw when all switches are on", () => {
    const r = runCore({
      allowLinkReuse: true,
      allowOldLinkAfterNew: true,
      discloseAccountExistence: true,
    });
    expect(r.tally.proven).toBe(3);
    expect(r.tally.dropped).toBe(0);
    const reuse = r.findings.find((f) => f.check === "link-reuse")!;
    expect(reuse.verdict).toBe("proven");
    // The log reads the demo line.
    expect(r.log.some((l) => l.text.includes("logged in with the second password"))).toBe(true);
  });

  it("proves nothing when the app is fixed", () => {
    const r = runCore(SECURE);
    expect(r.tally.proven).toBe(0);
    // Reuse and old-link drop; existence drops. None proven.
    for (const f of r.findings) expect(f.verdict).not.toBe("proven");
  });

  it("proves only the existence leak when that is the one switch on", () => {
    const r = runCore({ ...SECURE, discloseAccountExistence: true });
    expect(r.tally.proven).toBe(1);
    expect(r.findings[0].check).toBe("account-existence");
    expect(r.findings[0].attackerNeeds).toBe("nothing");
  });
});
