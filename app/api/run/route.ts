import { NextResponse } from "next/server";
import { runCore } from "../../../lib/runCore";
import type { Flaws } from "../../../lib/practiceApp";

// Runs the replay checks against the in-memory practice app with the switches
// the screen chose, and returns the real findings. No email provider is used
// on this path, so it needs no key and always works from the live link.
export async function POST(req: Request) {
  let flaws: Flaws = {
    allowLinkReuse: true,
    allowOldLinkAfterNew: true,
    discloseAccountExistence: true,
  };
  try {
    const body = (await req.json()) as Partial<Flaws>;
    flaws = {
      allowLinkReuse: !!body.allowLinkReuse,
      allowOldLinkAfterNew: !!body.allowOldLinkAfterNew,
      discloseAccountExistence: !!body.discloseAccountExistence,
    };
  } catch {
    // keep defaults
  }
  const result = runCore(flaws);
  return NextResponse.json(result);
}
