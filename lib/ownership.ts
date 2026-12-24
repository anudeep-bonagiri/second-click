// The ownership gate. Second Click tests a reset flow only after it finds a
// token file you were asked to place on the target, at a fixed path. This is
// what keeps the tool off any app you do not control, and Agentboxd's own terms
// require it: they forbid using inboxes to create accounts on services in
// breach of their terms. No ownership proof, no run.

import { createHash, randomBytes } from "node:crypto";

export const TOKEN_PATH = "/.well-known/second-click.txt";

// A token ties one target origin to one run. Place the printed line at
// TOKEN_PATH on your site, then the tool fetches it back and checks it.
export function makeToken(origin: string): string {
  const nonce = randomBytes(16).toString("hex");
  const tag = createHash("sha256").update(origin + nonce).digest("hex").slice(0, 16);
  return `second-click-owner=${nonce}.${tag}`;
}

export function tokenMatchesOrigin(token: string, origin: string): boolean {
  const m = /^second-click-owner=([0-9a-f]{32})\.([0-9a-f]{16})$/.exec(token.trim());
  if (!m) return false;
  const [, nonce, tag] = m;
  const want = createHash("sha256").update(origin + nonce).digest("hex").slice(0, 16);
  return timingSafe(tag, want);
}

// Decide whether a run may proceed, from the token file the target served.
export interface GateInput {
  origin: string; // e.g. https://app.example.com
  served: string | null; // the body fetched from origin + TOKEN_PATH, or null if missing
}

export interface GateResult {
  allowed: boolean;
  reason: string;
}

export function checkGate(input: GateInput): GateResult {
  if (input.served === null) {
    return {
      allowed: false,
      reason: `no token found at ${input.origin}${TOKEN_PATH}. Place the token line there to prove you own this app, then run again.`,
    };
  }
  if (!tokenMatchesOrigin(input.served, input.origin)) {
    return {
      allowed: false,
      reason: `the token at ${input.origin}${TOKEN_PATH} does not match this origin. A token is tied to one site.`,
    };
  }
  return { allowed: true, reason: `ownership proven for ${input.origin}` };
}

function timingSafe(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
