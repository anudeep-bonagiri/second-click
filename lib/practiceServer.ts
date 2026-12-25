// The practice app as its own web server on this computer, so the check can be
// tried on something that runs apart from it. It sends its reset mail to a file
// or to Mailpit, the way an app does in development, or out as real email, and
// it serves the owner file.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { appendFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { PracticeApp, type Flaws } from "./practiceApp.ts";
import { makeToken, TOKEN_PATH } from "./ownership.ts";

export interface PracticeOptions {
  port: number;
  flaws: Flaws;
  mail: { file: string } | { mailpit: string } | { send: (to: string, resetLink: string) => Promise<void> };
  ownerFile?: boolean;
}

export async function startPractice(o: PracticeOptions): Promise<{ server: Server; origin: string }> {
  const app = new PracticeApp(o.flaws);
  let origin = "";
  const server = createServer(async (req, res) => {
    const say = (status: number, text: string) => res.writeHead(status, { "content-type": "text/plain" }).end(text);
    if (req.url === TOKEN_PATH) return o.ownerFile === false ? say(404, "Not found") : say(200, makeToken(origin));
    if (req.method !== "POST") return say(404, "Not found");
    const { email = "", password = "", token = "" } = await readJson(req);
    if (req.url === "/signup") return say(app.signup(email, password).status, "Signed up");
    if (req.url === "/forgot") {
      const r = app.forgot(email);
      if (r.token) await deliver(o.mail, email, `${origin}/reset?token=${r.token}`);
      return say(r.status, r.bodyText);
    }
    if (req.url === "/reset") return say(app.reset(token, password).status, "Done");
    if (req.url === "/login") return app.login(email, password).loggedIn ? say(200, "Welcome") : say(401, "Wrong email or password");
    return say(404, "Not found");
  });
  await new Promise<void>((done, fail) => server.once("error", fail).listen(o.port, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, origin };
}

async function deliver(mail: PracticeOptions["mail"], to: string, link: string) {
  // Real email takes a second or two. The app answers without waiting for it,
  // because a slow answer tells a stranger that the account exists.
  if ("send" in mail) return void mail.send(to, link);
  const text = `Set a new password: ${link}`;
  if ("file" in mail) return appendFile(mail.file, `To: ${to}\n${text}\n\n`);
  await fetch(`${mail.mailpit}/api/v1/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ From: { Email: "practice@sc.test" }, To: [{ Email: to }], Subject: "Reset your password", Text: text }),
  });
}

function readJson(req: IncomingMessage): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}
