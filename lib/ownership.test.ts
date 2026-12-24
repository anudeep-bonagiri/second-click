import { describe, expect, it } from "vitest";
import { makeToken, tokenMatchesOrigin, checkGate, TOKEN_PATH } from "./ownership";

describe("ownership gate", () => {
  const origin = "https://app.example.com";

  it("accepts a token it made for that origin", () => {
    const token = makeToken(origin);
    expect(tokenMatchesOrigin(token, origin)).toBe(true);
  });

  it("rejects a token made for a different origin", () => {
    const token = makeToken(origin);
    expect(tokenMatchesOrigin(token, "https://evil.example.com")).toBe(false);
  });

  it("rejects a malformed token", () => {
    expect(tokenMatchesOrigin("not-a-token", origin)).toBe(false);
  });

  it("blocks a run when no token is served", () => {
    const r = checkGate({ origin, served: null });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain(TOKEN_PATH);
  });

  it("blocks a run when the served token is for another origin", () => {
    const r = checkGate({ origin, served: makeToken("https://other.example.com") });
    expect(r.allowed).toBe(false);
  });

  it("allows a run when the served token matches", () => {
    const r = checkGate({ origin, served: makeToken(origin) });
    expect(r.allowed).toBe(true);
    expect(r.reason).toContain("ownership proven");
  });
});
