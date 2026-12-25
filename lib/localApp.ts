// Points the three checks at an app on your own computer, from one small JSON
// file that says where its forms post to and where its mail lands in
// development. Every request to the app goes to this computer: any other address
// is refused before anything is sent, and redirects are read, never followed.
// Only the mail can come from outside, from the Agentboxd inboxes made for the run.

import { readFile } from "node:fs/promises";
import type { Postbox, Watch } from "./agentboxd.ts";
import type { CheckId } from "./findings.ts";
import { CHECKS, PASSWORDS, testAddress, type TargetAdapter } from "./httpRun.ts";

interface Call {
  path: string;
  method?: string;
  as?: "json" | "form";
  // {email}, {password}, {token} and {username} are filled in.
  send?: Record<string, unknown>;
}

export interface LocalAppConfig {
  name?: string;
  origin: string;
  signup: Call;
  forgot: Call;
  reset: Call;
  // What a login that worked looks like. Everything listed has to match.
  // `retry` tries a failed login once more after a short pause, for apps that
  // refuse two logins in quick succession (a session-token clash or a throttle).
  // It never rescues a wrong password: that fails both times.
  login: Call & { worked: { status?: number; location?: string; bodyIncludes?: string }; retry?: boolean };
  // Where the reset mail lands: a file the app prints it to, Mailpit, or real
  // inboxes from Agentboxd. `wait` is the time limit in seconds for one mail.
  mail: { file: string } | { mailpit: string } | { type: "agentboxd"; wait?: number };
  // Finds the reset token in the mail. The first group is the token.
  link: string;
}

// What was typed after "npm run check --": the file, and with --only the checks
// to run. A name that is not a check stops the run, so a typo is never a pass.
export function readArgs(args: string[]): { file: string; only: CheckId[] } {
  const usage = "npm run check -- my-app.json";
  const files: string[] = [];
  let names: string[] | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--only") names = (args[++i] ?? "").split(",");
    else if (args[i].startsWith("--only=")) names = args[i].slice("--only=".length).split(",");
    else if (args[i].startsWith("-")) throw new Error(`${args[i]} is not an option. Use ${usage}, with --only and a check if you want just that one.`);
    else files.push(args[i]);
  }
  if (files.length !== 1) throw new Error(`Say which one file describes your app: ${usage}`);
  if (!names) return { file: files[0], only: CHECKS };
  const wanted = names.map((n) => n.trim()).filter(Boolean);
  const unknown = wanted.filter((n) => !(CHECKS as string[]).includes(n));
  if (!wanted.length || unknown.length) {
    throw new Error(`${unknown.length ? `There is no check called ${unknown.join(", ")}.` : "--only needs the name of a check."} The checks are ${CHECKS.join(", ")}.`);
  }
  return { file: files[0], only: CHECKS.filter((c) => wanted.includes(c)) };
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function localOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error(`"${address}" is not a web address. Use something like http://localhost:3000.`);
  }
  if (!/^https?:$/.test(url.protocol) || !LOCAL.has(url.hostname)) {
    throw new Error(`${address} is not on this computer. This command only checks an app running on localhost.`);
  }
  return url.origin;
}

// A login name derived from the email's local part, for apps that want a
// username separate from the address (many sign-up forms do). Kept to
// [a-z0-9_], 3 to 20 characters, so common username rules accept it, and the
// same address always gives the same name so each account stays distinct. Used
// to fill {username}; no app is named or special-cased.
export function usernameFromEmail(email: string): string {
  const local = (email.split("@")[0] || "user").toLowerCase().replace(/[^a-z0-9_]+/g, "_");
  const trimmed = local.replace(/^_+|_+$/g, "") || "user";
  const name = trimmed.length < 3 ? `${trimmed}_sc` : trimmed;
  return name.slice(0, 20);
}

export function readConfig(text: string): LocalAppConfig {
  let c: LocalAppConfig;
  try {
    c = JSON.parse(text);
  } catch (e) {
    throw new Error(`The file is not valid JSON: ${(e as Error).message}`);
  }
  const missing = (["origin", "signup", "forgot", "reset", "login", "mail", "link"] as const).filter((k) => !c[k]);
  if (missing.length) throw new Error(`The file needs: ${missing.join(", ")}.`);
  if (!c.login.worked || Object.keys(c.login.worked).length === 0) {
    throw new Error('login needs "worked", for example { "status": 200 }, so a login that worked can be told from one that did not.');
  }
  for (const k of ["signup", "forgot", "reset", "login"] as const) {
    if (!/^\/(?!\/)/.test(c[k].path ?? "")) throw new Error(`${k} needs a path that starts with one slash, like /login.`);
  }
  if ("mailpit" in c.mail) c.mail.mailpit = localOrigin(c.mail.mailpit);
  else if ("type" in c.mail) {
    if (c.mail.type !== "agentboxd") throw new Error('The only mail type is "agentboxd".');
    const { wait = 60 } = c.mail;
    if (!(wait >= 1 && wait <= 120)) throw new Error("mail wait is a time limit in seconds, from 1 to 120.");
  } else if (!c.mail.file) throw new Error('mail needs "file", "mailpit" or "type": "agentboxd".');
  c.origin = localOrigin(c.origin);
  return c;
}

const WAIT_MS = 10_000;
// Long enough to land in a new wall-clock second, which is what clears a
// same-second session-token clash on apps whose token is stamped per second.
const RETRY_MS = 1_100;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const mailWait = (c: LocalAppConfig) => ("type" in c.mail ? (c.mail.wait ?? 60) * 1000 : WAIT_MS);

// postbox holds the Agentboxd inboxes when mail is read there. Without one the
// checks that need mail say so, and the rest still run.
export function localAdapter(c: LocalAppConfig, waitMs = mailWait(c), retryMs = RETRY_MS, postbox: Postbox | null = null): TargetAdapter {
  const link = new RegExp(c.link);
  const canRead = !("type" in c.mail) || !!postbox;

  async function send(call: Call, values: Record<string, string>): Promise<Response> {
    // {username} is derived from the address, so a form that needs a login name
    // as well as an email is reached without naming any one app.
    const full = "email" in values ? { ...values, username: usernameFromEmail(values.email) } : values;
    const fill = (t: string, enc = (v: string) => v) => t.replace(/\{(email|password|token|username)\}/g, (m, k) => (k in full ? enc(full[k]) : m));
    const fields = Object.fromEntries(Object.entries(call.send ?? {}).map(([k, v]) => [k, typeof v === "string" ? fill(v) : v]));
    const form = call.as === "form";
    const method = call.method ?? "POST";
    return fetch(c.origin + fill(call.path, encodeURIComponent), {
      method,
      redirect: "manual",
      headers: { "content-type": form ? "application/x-www-form-urlencoded" : "application/json", origin: c.origin },
      body: method === "GET" ? undefined : form ? new URLSearchParams(fields as Record<string, string>).toString() : JSON.stringify(fields),
    });
  }

  const tokenIn = (text: string): string | null => {
    const found = link.exec(text.replaceAll("&amp;", "&"))?.[1];
    if (!found) return null;
    try {
      return decodeURIComponent(found);
    } catch {
      return found;
    }
  };

  // Mail already there before the request does not count. The returned function
  // reads only what is new.
  async function mailbox(email: string): Promise<Watch> {
    if ("type" in c.mail) {
      if (postbox) return postbox.watch(email, tokenIn);
      return { next: async () => null, why: async () => "AGENTBOXD_API_KEY is not set, so no mail could be read" };
    }
    const why = async () => undefined;
    if ("file" in c.mail) {
      const { file } = c.mail;
      const all = () => readFile(file, "utf8").catch(() => "");
      const before = (await all()).length;
      return { next: async () => tokenIn((await all()).slice(before)), why };
    }
    const { mailpit } = c.mail;
    const list = async (): Promise<string[]> => {
      const r = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
      if (!r.ok) throw new Error(`Mailpit at ${mailpit} answered ${r.status}.`);
      return ((await r.json()).messages ?? []).map((m: { ID: string }) => m.ID);
    };
    const before = new Set(await list());
    const next = async () => {
      for (const id of await list()) {
        if (before.has(id)) continue;
        const m = await (await fetch(`${mailpit}/api/v1/message/${id}`)).json();
        const token = tokenIn(`${m.Text ?? ""}\n${m.HTML ?? ""}`);
        if (token) return token;
      }
      return null;
    };
    return { next, why };
  }

  return {
    name: c.name ?? "Your app",
    origin: c.origin,
    address: postbox ? (name) => postbox.address(name) : undefined,
    async signup(email, password) {
      await send(c.signup, { email, password });
    },
    async forgot(email, wantsMail = true) {
      const mail = wantsMail ? await mailbox(email) : null;
      const t0 = performance.now();
      const res = await send(c.forgot, { email });
      const body = await res.text();
      const ms = Math.round(performance.now() - t0);
      let token: string | null = null;
      if (mail) {
        const end = Date.now() + (canRead ? waitMs : 0);
        while (!(token = await mail.next(end - Date.now())) && Date.now() < end) await pause(100);
      }
      const noMail = mail && !token ? await mail.why() : undefined;
      // A page that repeats the address back is not giving anyone away.
      return { status: res.status, bodyText: body.replaceAll(email, "{email}"), ms, token, noMail };
    },
    async reset(token, password) {
      await send(c.reset, { token, password });
    },
    async login(email, password) {
      const w = c.login.worked;
      const attempt = async () => {
        const res = await send(c.login, { email, password });
        const body = await res.text();
        return (
          (w.status === undefined || res.status === w.status) &&
          (w.location === undefined || (res.headers.get("location") ?? "").includes(w.location)) &&
          (w.bodyIncludes === undefined || body.includes(w.bodyIncludes))
        );
      };
      if (await attempt()) return true;
      if (!c.login.retry) return false;
      await pause(retryMs);
      return attempt();
    },
  };
}

// Before any verdict: a new account, the right password, then a wrong one. If
// the login rule cannot tell those apart, a "proven" would mean nothing.
export async function loginProblem(adapter: TargetAdapter, tag = ""): Promise<string | null> {
  const email = testAddress(adapter, "control", tag);
  await adapter.signup(email, PASSWORDS.start);
  if (!(await adapter.login(email, PASSWORDS.start))) {
    return 'A new account could not log in. Check signup, login and login "worked" in your file.';
  }
  if (await adapter.login(email, PASSWORDS.wrong)) {
    return 'A wrong password also counted as logged in. Make login "worked" stricter in your file.';
  }
  return null;
}
