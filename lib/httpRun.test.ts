import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { runHttp, type TargetAdapter } from "./httpRun";
import { PracticeApp, SECURE, type Flaws } from "./practiceApp";
import { makeToken, TOKEN_PATH } from "./ownership";

// A real local HTTP target backed by the in-memory practice app, so the HTTP
// run loop is exercised end to end against a socket without any sponsor tech.
// It proves the adapter path produces the same verdicts as the in-process
// runCore, and that the ownership gate is enforced over a real fetch.
function startTarget(flaws: Flaws, serveToken: boolean): Promise<{ server: Server; origin: string }> {
  const app = new PracticeApp(flaws);
  // One link per email, captured from the practice app's forgot result.
  const tokens = new Map<string, string>();
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      if (url.pathname === TOKEN_PATH) {
        if (!serveToken) {
          res.writeHead(404).end("");
          return;
        }
        res.writeHead(200).end(makeToken(origin));
        return;
      }
      if (url.pathname === "/_token") {
        const email = url.searchParams.get("email") || "";
        res.writeHead(200, { "content-type": "text/plain" }).end(tokens.get(email) || "");
        return;
      }
      const body = await readJson(req);
      if (url.pathname === "/signup") {
        app.signup(body.email, body.password);
        res.writeHead(200).end("{}");
        return;
      }
      if (url.pathname === "/forgot") {
        const r = app.forgot(body.email);
        if (r.token) tokens.set(body.email, r.token);
        res.writeHead(r.status, { "content-type": "text/plain" }).end(r.bodyText);
        return;
      }
      if (url.pathname === "/reset") {
        app.reset(body.token, body.password);
        res.writeHead(200).end("{}");
        return;
      }
      if (url.pathname === "/login") {
        const r = app.login(body.email, body.password);
        res.writeHead(r.loggedIn ? 200 : 401).end("{}");
        return;
      }
      res.writeHead(404).end("");
    });
    server.listen(0, "127.0.0.1", () => {
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      resolve({ server, origin });
    });
  });
}

function readJson(req: import("node:http").IncomingMessage): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data ? JSON.parse(data) : {}));
  });
}

// The adapter maps the generic flow onto this target's own URLs. For the
// forgot step it reads the caught token back from a local lookup endpoint.
function adapterFor(origin: string): TargetAdapter {
  const post = async (path: string, b: Record<string, unknown>) =>
    fetch(origin + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  // The test target returns the token in the forgot response header for the
  // caught mail; real adapters read it from their own capture.
  const captured = new Map<string, string>();
  return {
    name: "practice-over-http",
    origin,
    async signup(email, password) {
      await post("/signup", { email, password });
    },
    async forgot(email) {
      const t0 = Date.now();
      const res = await post("/forgot", { email });
      const ms = Date.now() - t0 || 1;
      const bodyText = await res.text();
      // The practice target hands the token back directly; capture it per email.
      const tokenRes = await fetch(`${origin}/_token?email=${encodeURIComponent(email)}`);
      let token: string | null = null;
      if (tokenRes.ok) token = (await tokenRes.text()) || null;
      if (token) captured.set(email, token);
      return { status: res.status, bodyText, ms, token };
    },
    async reset(token, newPassword) {
      await post("/reset", { token, password: newPassword });
    },
    async login(email, password) {
      const res = await post("/login", { email, password });
      return res.status === 200;
    },
  };
}

let open: Server | null = null;
afterEach(() => {
  if (open) open.close();
  open = null;
});

describe("runHttp against a real local socket", () => {
  it("refuses to run when the target serves no ownership token", async () => {
    const { server, origin } = await startTarget(SECURE, false);
    open = server;
    const r = await runHttp(adapterFor(origin));
    expect(r.gate.allowed).toBe(false);
    expect(r.findings).toHaveLength(0);
    expect(r.tally.tried).toBe(0);
  });

  it("proves every flaw over HTTP when the switches are on", async () => {
    const { server, origin } = await startTarget(
      { allowLinkReuse: true, allowOldLinkAfterNew: true, discloseAccountExistence: true },
      true,
    );
    open = server;
    const r = await runHttp(adapterFor(origin));
    expect(r.gate.allowed).toBe(true);
    expect(r.tally.proven).toBe(3);
    expect(r.tally.dropped).toBe(0);
  });

  it("proves nothing over HTTP when the target is fixed", async () => {
    const { server, origin } = await startTarget(SECURE, true);
    open = server;
    const r = await runHttp(adapterFor(origin));
    expect(r.gate.allowed).toBe(true);
    expect(r.tally.proven).toBe(0);
    expect(r.tally.tried).toBe(3);
  });
});
