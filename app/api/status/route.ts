import { NextResponse } from "next/server";

// Reports, as booleans only, whether each sponsor's tech is wired. It never
// returns a key or any part of one. The screen uses this to say "connected" or
// "not connected" in plain words, so it never fakes a live email path.
export async function GET() {
  return NextResponse.json({
    agentboxd: {
      connected: !!process.env.AGENTBOXD_API_KEY,
      label: "fresh inboxes and the wait call for the email reset path",
    },
    anthropic: {
      connected: !!process.env.ANTHROPIC_API_KEY,
      label: "finds the sign-up and forgot-password forms on a real app",
    },
  });
}
