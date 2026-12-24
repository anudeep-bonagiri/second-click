// A small practice app you own, with a switch for each flaw. It is a real
// password reset flow kept in memory: sign up, request a reset, use the link,
// log in. The switches turn each known mistake on or off so a run can prove a
// flaw, you can paste the fix, and a rerun reads zero proved.
//
// This is a test target, labelled as one on screen. It is never the demo's
// result and never counts toward anyone else's numbers.

import { randomBytes } from "node:crypto";

export interface Flaws {
  // Leave a used reset link working, so the same link sets a password again.
  allowLinkReuse: boolean;
  // Leave an old reset link working after a newer one is sent.
  allowOldLinkAfterNew: boolean;
  // Tell an unknown address apart from a known one on the forgot page.
  discloseAccountExistence: boolean;
}

export const SECURE: Flaws = {
  allowLinkReuse: false,
  allowOldLinkAfterNew: false,
  discloseAccountExistence: false,
};

interface Account {
  email: string;
  password: string;
}

interface ResetLink {
  token: string;
  email: string;
  used: boolean;
  supersededByNewer: boolean;
}

export interface ForgotResult {
  status: number;
  bodyText: string;
  // The reset link token. On a real site this only arrives by email; on your
  // own practice target the owner path hands it back directly so the full loop
  // runs with no email provider. Null when the address has no account and the
  // app does not disclose that.
  token: string | null;
}

export class PracticeApp {
  private accounts = new Map<string, Account>();
  private links = new Map<string, ResetLink>();

  private flaws: Flaws;
  private newToken: () => string;

  // newToken is passed in when a run has to give the same links again.
  constructor(flaws: Flaws, newToken: () => string = () => randomBytes(16).toString("hex")) {
    this.flaws = flaws;
    this.newToken = newToken;
  }

  signup(email: string, password: string): { status: number } {
    if (this.accounts.has(email)) return { status: 409 };
    this.accounts.set(email, { email, password });
    return { status: 201 };
  }

  forgot(email: string): ForgotResult {
    const known = this.accounts.has(email);
    if (!known) {
      if (this.flaws.discloseAccountExistence) {
        return { status: 404, bodyText: "No account with that email.", token: null };
      }
      // Secure: same answer either way, no token.
      return { status: 200, bodyText: "If that email has an account, we sent a reset link.", token: null };
    }
    // Any earlier link for this email is now superseded by this newer one.
    for (const link of this.links.values()) {
      if (link.email === email) link.supersededByNewer = true;
    }
    const token = this.newToken();
    this.links.set(token, { token, email, used: false, supersededByNewer: false });
    const body = this.flaws.discloseAccountExistence
      ? "We sent a reset link to your email."
      : "If that email has an account, we sent a reset link.";
    return { status: 200, bodyText: body, token };
  }

  // Set a new password through a reset link. Returns whether it was accepted.
  reset(token: string, newPassword: string): { status: number; accepted: boolean } {
    const link = this.links.get(token);
    if (!link) return { status: 400, accepted: false };
    if (link.used && !this.flaws.allowLinkReuse) return { status: 400, accepted: false };
    if (link.supersededByNewer && !this.flaws.allowOldLinkAfterNew) return { status: 400, accepted: false };
    const acct = this.accounts.get(link.email);
    if (!acct) return { status: 400, accepted: false };
    acct.password = newPassword;
    link.used = true;
    return { status: 200, accepted: true };
  }

  login(email: string, password: string): { loggedIn: boolean } {
    const acct = this.accounts.get(email);
    return { loggedIn: !!acct && acct.password === password };
  }
}
