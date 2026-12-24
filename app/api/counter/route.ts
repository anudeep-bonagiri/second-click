import { NextResponse } from "next/server";
import { openCounter, findCounter, type TicketId } from "../../../lib/counter";
import type { Flaws } from "../../../lib/practiceApp";

// One step of a run against the in-memory practice app. "issue" opens a counter
// and issues the reset links, "punch" uses one link once and tries the login,
// "ask" sends the two forgot-page enquiries. Each answer is what the practice
// app returned for that step. "probe" asks the forgot page about one typed address. No email provider is used, so it needs no key.
export async function POST(req: Request) {
  let body: { action?: string; id?: string; ticket?: string; email?: string; flaws?: Partial<Flaws> } = {};
  try {
    body = await req.json();
  } catch {
    // an empty body is treated as "issue" with every fault on
  }

  if (!body.action || body.action === "issue") {
    const f = body.flaws;
    const flaws: Flaws = f
      ? {
          allowLinkReuse: !!f.allowLinkReuse,
          allowOldLinkAfterNew: !!f.allowOldLinkAfterNew,
          discloseAccountExistence: !!f.discloseAccountExistence,
        }
      : { allowLinkReuse: true, allowOldLinkAfterNew: true, discloseAccountExistence: true };
    const { id, counter } = openCounter(flaws);
    return NextResponse.json({ id, ...counter.snapshot() });
  }

  const counter = body.id ? findCounter(body.id) : null;
  if (!counter) {
    return NextResponse.json({ error: "gone" }, { status: 410 });
  }
  if (body.action === "punch" && (body.ticket === "reuse" || body.ticket === "old")) {
    const punch = counter.punch(body.ticket as TicketId);
    return NextResponse.json({ id: body.id, punch, ...counter.snapshot() });
  }
  if (body.action === "ask") {
    counter.ask();
    return NextResponse.json({ id: body.id, ...counter.snapshot() });
  }
  if (body.action === "probe") {
    const email = typeof body.email === "string" ? body.email.trim().slice(0, 120) : "";
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return NextResponse.json({ error: "not an address" }, { status: 400 });
    const probe = counter.probe(email);
    return NextResponse.json({ id: body.id, probe, ...counter.snapshot() });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
