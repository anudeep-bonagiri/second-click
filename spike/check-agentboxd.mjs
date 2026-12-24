// Spike: prove the core mechanic against the real Agentboxd API.
//
// It creates a real temporary inbox, prints its real address, then waits for a
// message to land in it. You trigger that message yourself (send a mail to the
// printed address, or request a password reset on your own app to it). The wait
// call is the mechanic the whole idea rests on. No mock, no sample.
//
// Reads AGENTBOXD_API_KEY from the environment. If it is missing, this prints
// one plain line and exits non-zero. No key ever appears in the output.

const BASE = "https://api.agentboxd.com/v1";
const key = process.env.AGENTBOXD_API_KEY;

if (!key) {
  console.error("AGENTBOXD_API_KEY is not set. Set it with: hack secret set AGENTBOXD_API_KEY, then hack secret env. Then run again.");
  process.exit(1);
}

const auth = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

async function main() {
  const t0 = Date.now();

  // 1. A real, receive-only inbox that wipes itself in 15 minutes.
  const createRes = await fetch(`${BASE}/inboxes`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ ttl_seconds: 900 }),
  });
  if (!createRes.ok) {
    console.error(`create inbox failed: HTTP ${createRes.status}. ${await short(createRes)}`);
    process.exit(2);
  }
  const inbox = await createRes.json();
  const id = inbox.id ?? inbox.data?.id;
  const address = inbox.address ?? inbox.data?.address;
  console.log(`inbox created: ${address}`);
  console.log(`send any email to that address now (or request a password reset to it on your own app).`);

  // 2. Record the time before the mail is triggered, then wait for it.
  const since = new Date().toISOString();
  const timeout = Number(process.env.SPIKE_TIMEOUT || 60);
  console.log(`waiting up to ${timeout} s for mail to arrive...`);

  const waitRes = await fetch(
    `${BASE}/inboxes/${id}/messages/wait?since=${encodeURIComponent(since)}&timeout=${Math.min(timeout, 60)}`,
    { headers: auth },
  );
  if (!waitRes.ok) {
    console.error(`wait call failed: HTTP ${waitRes.status}. ${await short(waitRes)}`);
    process.exit(3);
  }
  const waited = await waitRes.json();
  const msg = waited.data ?? waited;
  const secs = ((Date.now() - t0) / 1000).toFixed(1);

  if (!msg || (!msg.id && !msg.subject && !msg.from)) {
    console.log(`no mail arrived within ${timeout} s (total ${secs} s). The inbox and wait call both work; nothing was sent to it.`);
    // Not a failure of the tech: the address and wait call worked. Exit 0 so a
    // key-present run with no mail is distinguishable from a broken call above.
    process.exit(0);
  }

  console.log(`mail received after ${secs} s`);
  console.log(`  from:    ${msg.from ?? "(none)"}`);
  console.log(`  subject: ${msg.subject ?? "(none)"}`);

  // 3. Clean up: wipe the inbox now instead of waiting for expiry.
  await fetch(`${BASE}/inboxes/${id}`, { method: "DELETE", headers: auth }).catch(() => {});
  process.exit(0);
}

async function short(res) {
  try {
    const t = await res.text();
    return t.slice(0, 200);
  } catch {
    return "";
  }
}

main().catch((e) => {
  console.error(`spike error: ${e.message}`);
  process.exit(4);
});
