// npm run practice            the practice app on this computer, two holes open
// npm run practice -- --fixed the same app with every hole closed
// npm run practice -- --mailpit http://localhost:8025   send its mail to Mailpit
// npm run practice -- --real-mail reset@your-domain     send real email, from that address, to Agentboxd inboxes only

import { localOrigin } from "../lib/localApp.ts";
import { SECURE } from "../lib/practiceApp.ts";
import { startPractice } from "../lib/practiceServer.ts";
import { resetSender } from "../lib/sendMail.ts";

const args = process.argv.slice(2);
const after = (name: string) => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? "") : null);
const mailpit = after("--mailpit");
const from = after("--real-mail");
const fixed = args.includes("--fixed");
if (from !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from)) {
  console.log("--real-mail needs the address to send from, on a domain of yours: --real-mail reset@your-domain");
  process.exit(2);
}
const send = resetSender(from ?? "");
const { origin } = await startPractice({
  port: 4310,
  flaws: fixed ? SECURE : { allowLinkReuse: true, allowOldLinkAfterNew: false, discloseAccountExistence: true },
  mail:
    from !== null
      ? { send: (to, link) => send(to, link).catch((e) => console.log(`The reset mail was not sent: ${(e as Error).message}`)) }
      : mailpit !== null
        ? { mailpit: localOrigin(mailpit) }
        : { file: "practice-mail.log" },
});
const goes = from !== null ? "to Agentboxd inboxes as real email" : `to ${mailpit !== null ? "Mailpit" : "practice-mail.log"}`;
console.log(`Practice app on ${origin}, ${fixed ? "every hole closed" : "two holes open"}. Mail goes ${goes}. Ctrl+C stops it.`);
