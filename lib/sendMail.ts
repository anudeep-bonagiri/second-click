// Real email out of the practice app. It has no mail provider: it looks up the
// mail server for the address and hands the mail over itself, encrypted, on
// port 25. It only writes to Agentboxd's temporary inboxes, so the practice app
// can never mail a person.

import { resolveMx } from "node:dns/promises";
import nodemailer from "nodemailer";

const INBOXES = "tmp.agentboxd.com";

export function resetSender(from: string) {
  return async (to: string, link: string): Promise<void> => {
    if (!to.endsWith(`@${INBOXES}`)) throw new Error(`the practice app only sends mail to ${INBOXES}`);
    const [server] = (await resolveMx(INBOXES)).sort((a, b) => a.priority - b.priority);
    const out = nodemailer.createTransport({ host: server.exchange, port: 25, requireTLS: true, name: "[127.0.0.1]", connectionTimeout: 15_000 });
    const mail = {
      from: { name: "Practice app", address: from },
      to,
      subject: "Second Click practice app: reset your password",
      text: [
        "Someone asked for a new password for this account on the Second Click practice app.",
        "The practice app runs on the computer of the person testing it, so this link only opens there:",
        "",
        link,
        "",
        "If you did not ask for it, ignore this mail. Nothing changes until the link is used.",
      ].join("\n"),
    };
    await out.sendMail(mail).catch((e) => {
      throw e.command === "CONN" ? new Error(`${e.message}. Many home networks block port 25.`) : e;
    });
  };
}
