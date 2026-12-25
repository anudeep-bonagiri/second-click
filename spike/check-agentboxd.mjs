// Spike: one real mail, from this computer to a new Agentboxd inbox and back
// through the wait call. No mock, no sample.
//
//   npm run spike -- reset@your-domain
//
// The address is the one the mail is sent from. Reads AGENTBOXD_API_KEY from
// .env.local or the environment, and never prints it.

import { Postbox } from "../lib/agentboxd.ts";
import { resetSender } from "../lib/sendMail.ts";

const stop = (why) => {
  console.error(why);
  process.exit(1);
};
try {
  process.loadEnvFile(".env.local");
} catch {}
const key = process.env.AGENTBOXD_API_KEY;
const from = process.argv[2];
if (!key) stop("AGENTBOXD_API_KEY is not set. Put it in .env.local, then run again.");
if (!from?.includes("@")) stop("Say which address to send from: npm run spike -- reset@your-domain");

const box = await Postbox.open(["spike"], key).catch((e) => stop(e.message));
try {
  const address = box.address("spike");
  const mail = await box.watch(address, (text) => /token=(\w+)/.exec(text)?.[1] ?? null);
  const sent = Math.random().toString(16).slice(2).padEnd(12, "0");
  await resetSender(from)(address, `http://127.0.0.1:4310/reset?token=${sent}`);
  const got = await mail.next(60_000);
  if (!got) console.log(`No mail to read after 60 seconds: ${(await mail.why()) ?? "it never arrived"}.`);
  for (const m of box.mails) console.log(`Mail to ${m.to} came back ${m.seconds} seconds after it was sent\n  From: ${m.from}\n  Subject: ${m.subject}\n  Link: ${m.link}`);
  if (got) console.log(`The token that came back is ${got === sent ? "the one that was sent" : "NOT the one that was sent"}.`);
  process.exitCode = got === sent ? 0 : 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  console.log(`Inboxes left behind: ${await box.close()}`);
}
