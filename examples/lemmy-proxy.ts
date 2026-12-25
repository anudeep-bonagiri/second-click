// A tiny local proxy, part of the Lemmy example on purpose.
//
// Second Click proves you own an app by reading a token file it asks you to
// place at /.well-known/second-click.txt on the same address as the app. Lemmy's
// API has nowhere to put that file, so this proxy serves that one path and
// forwards everything else straight to Lemmy. The owner file and the app then
// answer on one origin, which is what the ownership gate checks.
//
//   node examples/lemmy-proxy.ts
//
// It listens on 127.0.0.1:48620 (the origin in examples/lemmy.json) and forwards
// to Lemmy on 127.0.0.1:48621 (what lemmy-compose.yml publishes). The token is
// tied to this origin and computed once at start, by the same code the tool uses.

import { createServer, request } from "node:http";
import { makeToken, TOKEN_PATH } from "../lib/ownership.ts";

const HOST = "127.0.0.1";
const LISTEN_PORT = Number(process.env.SC_PROXY_PORT ?? 48620);
const UPSTREAM_PORT = Number(process.env.SC_LEMMY_PORT ?? 48621);
const origin = `http://${HOST}:${LISTEN_PORT}`;
const token = makeToken(origin);

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === TOKEN_PATH) {
    res.writeHead(200, { "content-type": "text/plain" }).end(token);
    return;
  }
  const up = request(
    {
      host: HOST,
      port: UPSTREAM_PORT,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: `${HOST}:${UPSTREAM_PORT}` },
    },
    (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      upRes.pipe(res);
    },
  );
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end("proxy: Lemmy is not reachable yet");
  });
  req.pipe(up);
});

server.listen(LISTEN_PORT, HOST, () => {
  console.log(`ownership proxy on ${origin} -> Lemmy at http://${HOST}:${UPSTREAM_PORT}`);
  console.log(`serving ${TOKEN_PATH}`);
});
