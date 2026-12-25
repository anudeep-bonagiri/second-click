// The Agentboxd part, against a small fake of its API on this computer. No key
// and no real mail: the runs with real mail are in docs/PROOF.md.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createServer, type RequestListener, type Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "./agentboxd";
import { ACCOUNTS, CHECKS, runHttp } from "./httpRun";
import { localAdapter, readConfig, type LocalAppConfig } from "./localApp";
import { SECURE, type Flaws } from "./practiceApp";
import { startPractice } from "./practiceServer";
import { resetSender } from "./sendMail";

const OPEN: Flaws = { allowLinkReuse: true, allowOldLinkAfterNew: true, discloseAccountExistence: true };
const KEY = "mr_test_key_that_must_not_be_shown";
const NAMES = ["control", ...CHECKS.flatMap((c) => ACCOUNTS[c])];

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface FakeMessage {
  id: string;
  from: string;
  subject: string;
  text: string;
  html: null;
  created_at: string;
  screening: { state: string; reason: string | null };
  ai: null;
}

// Behaves the way the real API was seen to: temporary inboxes, a wait call that
// holds the line open, and a delete that really removes the inbox.
class Fake {
  api = "";
  made: string[] = [];
  live = new Map<string, FakeMessage[]>();
  waits = 0;
  waitStatus = 200;
  most = 25;
  private n = 0;

  async start() {
    this.api = await serve(async (req, res) => {
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: { code: "unauthorized" } });
      const url = new URL(req.url!, "http://x");
      const [, , address, , wait] = url.pathname.split("/");
      if (req.method === "POST") {
        if (this.live.size >= this.most) return json(429, { error: { code: "temporary_inbox_limit" } });
        const made = `box${++this.n}abcdefg@tmp.agentboxd.com`;
        this.made.push(made);
        this.live.set(made, []);
        return json(201, { id: made, address: made, created_at: new Date().toISOString() });
      }
      const mail = this.live.get(decodeURIComponent(address));
      if (!mail) return json(404, { error: { code: "not_found" } });
      if (req.method === "DELETE") {
        this.live.delete(decodeURIComponent(address));
        return res.writeHead(204).end();
      }
      if (!wait) return json(200, { data: mail });
      this.waits++;
      if (this.waitStatus !== 200) return json(this.waitStatus, { error: { code: "internal" } });
      const since = Date.parse(url.searchParams.get("since")!);
      const end = Date.now() + Number(url.searchParams.get("timeout")) * 1000;
      const find = () => mail.find((m) => Date.parse(m.created_at) >= since && m.screening.state !== "held");
      while (!find() && Date.now() < end && !res.destroyed) await new Promise((r) => setTimeout(r, 10));
      return json(200, { data: find() ?? null });
    });
    return this;
  }

  put(address: string, text: string, state = "pending", reason: string | null = null) {
    this.live.get(address)?.push({
      id: `m${++this.n}`,
      from: "Practice app <reset@example.com>",
      subject: "Reset your password",
      text,
      html: null,
      created_at: new Date().toISOString(),
      screening: { state, reason },
      ai: null,
    });
  }
}

let fake: Fake;
beforeEach(async () => {
  fake = await new Fake().start();
});

const json = (origin: string, more: object = {}) =>
  JSON.stringify({
    origin,
    signup: { path: "/signup", send: { email: "{email}", password: "{password}" } },
    forgot: { path: "/forgot", send: { email: "{email}" } },
    reset: { path: "/reset", send: { token: "{token}", password: "{password}" } },
    login: { path: "/login", send: { email: "{email}", password: "{password}" }, worked: { status: 200 } },
    mail: { type: "agentboxd" },
    link: "token=([\\w%-]+)",
    ...more,
  });
const config = (origin: string): LocalAppConfig => readConfig(json(origin));

// The practice app, mailing its links into the fake a moment after it answers.
const soon = (to: string, link: string): void => void setTimeout(() => fake.put(to, `Reset: ${link}`), 30);
async function app(flaws: Flaws, send = soon, ownerFile = true) {
  const asked: string[] = [];
  const { server, origin } = await startPractice({ port: 0, flaws, ownerFile, mail: { send: async (to, link) => (asked.push(to), send(to, link)) } });
  servers.push(server);
  return { origin, asked };
}

async function run(origin: string, waitMs?: number) {
  const box = await Postbox.open(NAMES, KEY, fake.api);
  const r = await runHttp(localAdapter(config(origin), waitMs, undefined, box));
  return { ...r, box, verdicts: Object.fromEntries(r.findings.map((f) => [f.check, f.verdict])) };
}

describe("reset links read from Agentboxd inboxes", () => {
  it("proves the holes that are open and none that are closed", async () => {
    const open = await run((await app(OPEN)).origin);
    expect(open.tally).toMatchObject({ tried: 3, proven: 3 });
    const closed = await run((await app(SECURE)).origin);
    expect(closed.tally).toMatchObject({ tried: 3, proven: 0, dropped: 3 });
  });

  it("gives the app only addresses it made, and leaves no inbox behind", async () => {
    const { origin, asked } = await app(OPEN);
    const { box } = await run(origin);
    expect(asked.length).toBeGreaterThan(0);
    for (const to of asked) expect(fake.made).toContain(to);
    expect(await box.close()).toBe(0);
    expect(fake.live.size).toBe(0);
  });

  it("cuts the address and the token short in what it shows", async () => {
    const { origin } = await app(OPEN);
    const { box } = await run(origin);
    expect(box.mails).toHaveLength(3);
    const shown = JSON.stringify(box.mails);
    expect(shown).not.toMatch(/[0-9a-f]{32}/);
    for (const address of fake.made) expect(shown).not.toContain(address);
    expect(box.mails[0]).toMatchObject({ from: "Practice app <reset@example.com>", subject: "Reset your password" });
  });

  it("skips a mail with no link and one that was there before", async () => {
    const box = await Postbox.open(["reuse"], KEY, fake.api);
    const address = box.address("reuse");
    const tokenIn = (t: string) => /token=(\w+)/.exec(t)?.[1] ?? null;
    fake.put(address, "Welcome: token=old");
    await new Promise((r) => setTimeout(r, 5));
    const watch = await box.watch(address, tokenIn);
    fake.put(address, "Someone asked for a new password.");
    setTimeout(() => fake.put(address, "Reset: token=fresh"), 40);
    let token: string | null = null;
    for (let i = 0; i < 5 && !token; i++) token = await watch.next(1000);
    expect(token).toBe("fresh");
  });
});

describe("mail that cannot be read is not a pass", () => {
  it("says not tested when no mail comes before the time limit", async () => {
    const { verdicts, findings } = await run((await app(SECURE, () => {})).origin, 200);
    expect(verdicts).toEqual({ "link-reuse": "not-tested", "old-link-after-new": "not-tested", "account-existence": "dropped" });
    expect(findings.find((f) => f.check === "link-reuse")?.because).toMatch(/^mail never arrived/);
  });

  it("says so when Agentboxd held the mail back", async () => {
    const { findings } = await run((await app(OPEN, (to, link) => fake.put(to, link, "held", "phishing"))).origin, 200);
    const reuse = findings.find((f) => f.check === "link-reuse");
    expect(reuse?.verdict).toBe("not-tested");
    expect(reuse?.because).toContain("held it back (phishing)");
  });

  it("says so when the wait call fails", async () => {
    fake.waitStatus = 500;
    const { findings } = await run((await app(OPEN)).origin, 200);
    const reuse = findings.find((f) => f.check === "link-reuse");
    expect(reuse?.verdict).toBe("not-tested");
    expect(reuse?.because).toContain("status 500");
  });

  it("deletes what it made when an inbox is refused, and never shows the key", async () => {
    fake.most = 1;
    const e = await Postbox.open(NAMES, KEY, fake.api).catch((x: Error) => x);
    expect((e as Error).message).toContain("temporary_inbox_limit");
    expect((e as Error).message).not.toContain(KEY);
    expect(fake.live.size).toBe(0);
  });
});

describe("the command", () => {
  let dir = "";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "second-click-"));
  });
  afterEach(() => rm(dir, { recursive: true }));

  // Runs in an empty folder, so a real key in .env.local is never picked up.
  async function command(origin: string, key: string | undefined, args: string[] = [], more = {}, onStart?: (kill: () => void) => void) {
    await writeFile(join(dir, "app.json"), json(origin, more));
    const env = { ...process.env, AGENTBOXD_API_URL: fake.api, AGENTBOXD_API_KEY: key };
    return new Promise<{ code: number; out: string }>((done) => {
      const child = execFile(process.execPath, [join(__dirname, "../scripts/check.ts"), "app.json", ...args], { cwd: dir, env }, (e, stdout, stderr) =>
        done({ code: child.exitCode ?? Number(e?.code ?? -1), out: stdout + stderr }),
      );
      onStart?.(() => child.kill("SIGINT"));
    });
  }

  it("uses two inboxes for one link check, shows the mail and deletes both", async () => {
    const { code, out } = await command((await app(OPEN)).origin, KEY, ["--only", "link-reuse"]);
    expect(code).toBe(1);
    expect(out).toContain("1 tried: 1 proven");
    expect(out).toContain("Subject: Reset your password");
    expect(out).toContain("2 Agentboxd inboxes made for this run, 2 deleted.");
    expect(out).not.toContain(KEY);
    expect(fake.made).toHaveLength(2);
    expect(fake.live.size).toBe(0);
  });

  it("says in one line that the key is missing and runs what needs no mail", async () => {
    const { code, out } = await command((await app(SECURE)).origin, undefined);
    expect(code).toBe(2);
    expect(out.split("\n")[0]).toContain("AGENTBOXD_API_KEY is not set");
    expect(out).toContain("1 tried: 0 proven, 1 no hole found. 2 not tested, which is not a pass");
    expect(fake.made).toHaveLength(0);
  });

  it("makes no inbox before the owner file is found", async () => {
    const { code, out } = await command((await app(OPEN, undefined, false)).origin, KEY);
    expect(code).toBe(2);
    expect(out).toContain("Nothing was tried.");
    expect(fake.made).toHaveLength(0);
  });

  it("deletes the inboxes when it stops on a wrong setup", async () => {
    const login = { path: "/login", send: { email: "{email}", password: "nope" }, worked: { status: 200 } };
    const { code } = await command((await app(OPEN)).origin, KEY, [], { login });
    expect(code).toBe(2);
    expect(fake.made.length).toBeGreaterThan(0);
    expect(fake.live.size).toBe(0);
  });

  it("deletes the inboxes on Ctrl+C while it waits for mail", async () => {
    const { origin } = await app(OPEN, () => {});
    const { code } = await command(origin, KEY, ["--only", "link-reuse"], {}, async (kill) => {
      while (!fake.waits) await new Promise((r) => setTimeout(r, 20));
      kill();
    });
    expect(code).toBe(130);
    expect(fake.made).toHaveLength(2);
    expect(fake.live.size).toBe(0);
  });
});

describe("limits on where mail and requests go", () => {
  it("still refuses an app that is not on this computer", () => {
    expect(() => config("https://example.com")).toThrow(/not on this computer/);
  });

  it("refuses an unknown mail type and a wait that is too long", () => {
    expect(() => readConfig(json("http://localhost:1", { mail: { type: "gmail" } }))).toThrow(/agentboxd/);
    expect(() => readConfig(json("http://localhost:1", { mail: { type: "agentboxd", wait: 9999 } }))).toThrow(/1 to 120/);
    expect(() => readConfig(json("http://localhost:1", { mail: {} }))).toThrow(/mail needs/);
  });

  it("never lets the practice app mail anyone but an Agentboxd inbox", async () => {
    await expect(resetSender("reset@example.com")("person@example.com", "x")).rejects.toThrow(/only sends mail to tmp.agentboxd.com/);
  });
});
