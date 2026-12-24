// npm run practice            the practice app on this computer, two holes open
// npm run practice -- --fixed the same app with every hole closed
// npm run practice -- --mailpit http://localhost:8025   send its mail to Mailpit

import { localOrigin } from "../lib/localApp.ts";
import { SECURE } from "../lib/practiceApp.ts";
import { startPractice } from "../lib/practiceServer.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--mailpit");
const fixed = args.includes("--fixed");
const { origin } = await startPractice({
  port: 4310,
  flaws: fixed ? SECURE : { allowLinkReuse: true, allowOldLinkAfterNew: false, discloseAccountExistence: true },
  mail: at >= 0 ? { mailpit: localOrigin(args[at + 1]) } : { file: "practice-mail.log" },
});
console.log(`Practice app on ${origin}, ${fixed ? "every hole closed" : "two holes open"}. Mail goes to ${at >= 0 ? "Mailpit" : "practice-mail.log"}. Ctrl+C stops it.`);
