import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type RequestListener, type Server } from "node:http";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHttp } from "./httpRun";
import { localAdapter, localOrigin, loginProblem, readConfig, type LocalAppConfig } from "./localApp";
import { makeToken, TOKEN_PATH } from "./ownership";
import { PracticeApp, SECURE, type Flaws } from "./practiceApp";
import { startPractice } from "./practiceServer";

const OPEN: Flaws = { allowLinkReuse: true, allowOldLinkAfterNew: true, discloseAccountExistence: true };
const creds = { email: "{email}", password: "{password}" };

let dir = "";
let file = "";
const servers: Server[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "second-click-"));
  file = join(dir, "mail.log");
});
afterEach(async () => {
  for (const s of servers.splice(0)) s.close();
  await rm(dir, { recursive: true });
});

const config = (origin: string, more: Partial<LocalAppConfig> = {}): LocalAppConfig =>
  readConfig(
    JSON.stringify({
      origin,
      signup: { path: "/signup", send: creds },
      forgot: { path: "/forgot", send: { email: "{email}" } },
      reset: { path: "/reset", send: { token: "{token}", password: "{password}" } },
      login: { path: "/login", send: creds, worked: { status: 200 } },
      mail: { file },
      link: "token=([\\w%-]+)",
      ...more,
    }),
  );

async function practice(flaws: Flaws, ownerFile = true) {
  const { server, origin } = await startPractice({ port: 0, flaws, mail: { file }, ownerFile });
  servers.push(server);
  return origin;
}

async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("only this computer", () => {
  it("takes localhost and nothing else", () => {
    expect(localOrigin("http://localhost:3000/login")).toBe("http://localhost:3000");
    expect(localOrigin("http://[::1]:3000")).toBe("http://[::1]:3000");
    for (const far of ["https://example.com", "http://192.168.1.4:3000", "http://localhost.example.com", "http://localhost@example.com", "file:///etc", "nope"])
      expect(() => localOrigin(far), far).toThrow();
  });

  it("does not let a path or a mail catcher point somewhere else", () => {
    expect(() => config("http://localhost:3000", { login: { path: "//example.com/login", worked: { status: 200 } } })).toThrow(/one slash/);
    expect(() => config("http://localhost:3000", { mail: { mailpit: "https://example.com" } })).toThrow(/not on this computer/);
  });

  it("asks how a login that worked looks", () => {
    expect(() => config("http://localhost:3000", { login: { path: "/login", worked: {} } })).toThrow(/worked/);
  });
});

describe("a separate app, read through its config file", () => {
  it("proves all three holes when they are open and none when they are closed", async () => {
    const open = await runHttp(localAdapter(config(await practice(OPEN))));
    expect(open.tally).toMatchObject({ tried: 3, proven: 3 });
    const closed = await runHttp(localAdapter(config(await practice(SECURE))));
    expect(closed.tally).toMatchObject({ tried: 3, proven: 0, dropped: 3 });
  });

  it("stops before signing anyone up when the owner file is missing", async () => {
    const r = await runHttp(localAdapter(config(await practice(OPEN, false))));
    expect(r.gate.allowed).toBe(false);
    expect(r.findings).toHaveLength(0);
  });

  it("says not tested when no mail arrives", async () => {
    const origin = await practice(OPEN);
    const r = await runHttp(localAdapter(config(origin, { mail: { file: join(dir, "wrong.log") } }), 50));
    expect(r.findings.filter((f) => f.verdict === "not-tested")).toHaveLength(2);
  });

  it("reads mail from Mailpit, and only the mail that came after the request", async () => {
    const mails: { ID: string; to: string; Text: string }[] = [];
    const mailpit = await serve((req, res) => {
      const url = new URL(req.url!, "http://x");
      if (url.pathname === "/api/v1/send") {
        let data = "";
        req.on("data", (c) => (data += c)).on("end", () => {
          const m = JSON.parse(data);
          mails.unshift({ ID: `m${mails.length}`, to: m.To[0].Email, Text: m.Text });
          res.end("{}");
        });
        return;
      }
      const one = url.pathname.split("/message/")[1];
      const q = url.searchParams.get("query") ?? "";
      res.end(JSON.stringify(one ? mails.find((m) => m.ID === one) : { messages: mails.filter((m) => q === `to:"${m.to}"`) }));
    });
    const { server, origin } = await startPractice({ port: 0, flaws: SECURE, mail: { mailpit } });
    servers.push(server);
    const app = localAdapter(config(origin, { mail: { mailpit } }));
    await app.signup("a@sc.test", "x");
    const first = (await app.forgot("a@sc.test")).token;
    const second = (await app.forgot("a@sc.test")).token;
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).toMatch(/^[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
  });
});

describe("a login rule that proves something", () => {
  it("refuses a rule that also accepts a wrong password", async () => {
    const origin = await practice(OPEN);
    expect(await loginProblem(localAdapter(config(origin)))).toBeNull();
    const loose = config(origin, { login: { path: "/forgot", send: creds, worked: { status: 200 } } });
    expect(await loginProblem(localAdapter(loose), "-2")).toMatch(/wrong password/);
    const strict = config(origin, { login: { path: "/login", send: creds, worked: { status: 302 } } });
    expect(await loginProblem(localAdapter(strict), "-3")).toMatch(/could not log in/);
  });
});

// Apps that are right in ways the first version of this tool called holes, and
// apps set up wrong in ways it called safe. Found by trying to break it.
type Odd = "one mail a minute" | "resends the same link" | "older link lives until the password changes" | "refuses with 403" | "wants a digit" | "all three holes";
async function oddApp(...odd: Odd[]) {
  const is = (o: Odd) => odd.includes(o);
  const users = new Map<string, string>();
  const links = new Map<string, { email: string; dead: boolean }>();
  const mailed = new Set<string>();
  const holes = is("all three holes");
  let asked = 0;
  const origin: string = await serve(async (req, res) => {
    if (req.url === TOKEN_PATH) return void res.end(makeToken(origin));
    let data = "";
    for await (const c of req) data += c;
    const b = JSON.parse(data || "{}");
    const say = (status: number, text = "ok") => void res.writeHead(status).end(text);
    const weak = is("wants a digit") && !/\d/.test(b.password ?? "");
    if (req.url === "/signup") return weak ? say(400) : (users.set(b.email, b.password), say(201));
    if (req.url === "/login") return say(users.has(b.email) && users.get(b.email) === b.password ? 200 : 401);
    if (req.url === "/forgot") {
      if (is("refuses with 403") && ++asked > 4) return say(403, "Too many requests");
      if (!users.has(b.email)) return holes ? say(404, "No account") : say(200, "Sent");
      const open = [...links].filter(([, l]) => l.email === b.email && !l.dead);
      if (is("one mail a minute") && mailed.has(b.email)) return say(200, "Sent");
      mailed.add(b.email);
      let token = is("resends the same link") ? open[0]?.[0] : undefined;
      if (!token) {
        if (!is("older link lives until the password changes") && !holes) for (const [, l] of open) l.dead = true;
        links.set((token = `t${links.size}${Math.random().toString(36).slice(2)}`), { email: b.email, dead: false });
      }
      await appendFile(file, `${origin}/reset?token=${token}\n`);
      return say(200, "Sent");
    }
    if (req.url === "/reset") {
      const l = links.get(b.token);
      if (!l || l.dead || weak) return say(400);
      users.set(l.email, b.password);
      if (!holes) for (const x of links.values()) if (x.email === l.email) x.dead = true;
      return say(200);
    }
    say(404);
  });
  return origin;
}
const verdicts = async (c: LocalAppConfig) => {
  const adapter = localAdapter(c, 150);
  expect(await loginProblem(adapter)).toBeNull();
  const r = await runHttp(adapter);
  return Object.fromEntries(r.findings.map((f) => [f.check, f.verdict]));
};

describe("correct apps that are easy to accuse", () => {
  it("never calls one of them a hole", async () => {
    const none = { "link-reuse": "dropped", "account-existence": "dropped" };
    expect(await verdicts(config(await oddApp("one mail a minute")))).toEqual({ ...none, "old-link-after-new": "not-tested" });
    expect(await verdicts(config(await oddApp("resends the same link")))).toEqual({ ...none, "old-link-after-new": "not-tested" });
    expect(await verdicts(config(await oddApp("older link lives until the password changes")))).toEqual({ ...none, "old-link-after-new": "dropped" });
    expect((await verdicts(config(await oddApp("refuses with 403"))))["account-existence"]).toBe("not-tested");
    expect(await verdicts(config(await oddApp("wants a digit")))).toEqual({ ...none, "old-link-after-new": "dropped" });
  });
});

describe("a setup that is wrong", () => {
  it("proves the holes when the setup is right, password rules and all", async () => {
    expect(new Set(Object.values(await verdicts(config(await oddApp("all three holes", "wants a digit")))))).toEqual(new Set(["proven"]));
  });

  it("never gives the all clear when the reset path is wrong", async () => {
    const v = await verdicts(config(await oddApp("all three holes"), { reset: { path: "/wrong", send: { token: "{token}", password: "{password}" } } }));
    expect(v).toEqual({ "link-reuse": "not-tested", "old-link-after-new": "not-tested", "account-existence": "proven" });
  });
});

// Another common shape: HTML forms, redirects after login, and a page that
// repeats the address back.
async function formApp(forgotPage: (email: string, n: number) => { status?: number; text: string }) {
  const app = new PracticeApp(SECURE);
  let asked = 0;
  const origin: string = await serve(async (req, res) => {
    if (req.url === TOKEN_PATH) return void res.end(makeToken(origin));
    let data = "";
    for await (const c of req) data += c;
    const f = Object.fromEntries(new URLSearchParams(data));
    if (req.url === "/signup") app.signup(f.email, f.password);
    if (req.url === "/forgot") {
      const r = app.forgot(f.email);
      if (r.token) await appendFile(file, `<a href="http://x/new?u=1&amp;token=${r.token}">Reset</a>`);
      const page = forgotPage(f.email, ++asked);
      return void res.writeHead(page.status ?? 200).end(page.text);
    }
    if (req.url === "/reset") app.reset(f.token, f.password);
    if (req.url === "/login") return void res.writeHead(302, { location: app.login(f.email, f.password).loggedIn ? "/home" : "/login?failed" }).end();
    res.end("ok");
  });
  const form = "form" as const;
  return config(origin, {
    signup: { path: "/signup", as: form, send: creds },
    forgot: { path: "/forgot", as: form, send: { email: "{email}" } },
    reset: { path: "/reset", as: form, send: { token: "{token}", password: "{password}" } },
    login: { path: "/login", as: form, send: creds, worked: { status: 302, location: "/home" } },
  });
}
const check3 = async (c: LocalAppConfig) => {
  const adapter = localAdapter(c);
  expect(await loginProblem(adapter)).toBeNull();
  return (await runHttp(adapter)).findings.find((f) => f.check === "account-existence")!;
};

describe("a forms and redirects app", () => {
  it("does not call a page that repeats the address a leak", async () => {
    const f = await check3(await formApp((email) => ({ text: `If ${email} has an account, we sent a link.` })));
    expect(f.verdict).toBe("dropped");
  });

  it("says not tested when the page changes every time", async () => {
    const f = await check3(await formApp((_, n) => ({ text: `<input name="csrf" value="${n}">` })));
    expect(f.verdict).toBe("not-tested");
  });

  it("says not tested when the app starts refusing requests", async () => {
    const f = await check3(await formApp((_, n) => (n > 4 ? { status: 429, text: "Slow down" } : { text: "Sent" })));
    expect(f.verdict).toBe("not-tested");
    expect(f.because).toContain("429");
  });
});
