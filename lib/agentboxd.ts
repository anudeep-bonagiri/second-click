// Real inboxes for the test accounts, from Agentboxd (https://agentboxd.com).
//
// Every address given to the app under test is a temporary inbox made for this
// run, so its mail can only go to inboxes this tool made. The reset mail comes
// back through Agentboxd's wait call, which holds the line open until mail
// lands or the time limit is up. The inboxes are deleted at the end, and wipe
// themselves after 15 minutes if this program is stopped before it can.

const API = "https://api.agentboxd.com/v1";
const TTL_SECONDS = 900;
const LONGEST_WAIT = 60; // seconds, the most one wait call takes

interface Inbox {
  id: string;
  address: string;
  created_at: string;
}

interface Message {
  id: string;
  from: string;
  subject: string;
  text: string | null;
  html: string | null;
  created_at: string;
  screening?: { state: string; reason: string | null };
  ai?: { verification?: { link: string | null } | null };
}

// One reset mail, as it may be shown: the address and the token are cut short.
export interface MailSeen {
  to: string;
  from: string;
  subject: string;
  link: string;
  seconds: number; // from the request to the app until the wait call returned
}

export interface Watch {
  // Waits up to this long for a mail with a token. Null when none came.
  next(ms: number): Promise<string | null>;
  // Why there is no token, when more is known than that no mail came.
  why(): Promise<string | undefined>;
}

export class Postbox {
  readonly mails: MailSeen[] = [];
  private inboxes = new Map<string, Inbox>();
  private key: string;
  private api: string;

  private constructor(key: string, api: string) {
    this.key = key;
    this.api = api;
  }

  // One new inbox per name. If one cannot be made, the others are deleted again.
  static async open(names: string[], key: string, api = API): Promise<Postbox> {
    const box = new Postbox(key, api);
    try {
      for (const name of names) box.inboxes.set(name, await box.call("POST", "/inboxes", { ttl_seconds: TTL_SECONDS }));
    } catch (e) {
      await box.close();
      throw new Error(`Agentboxd could not make an inbox: ${(e as Error).message}.`);
    }
    return box;
  }

  get size(): number {
    return this.inboxes.size;
  }

  address(name: string): string {
    const inbox = this.inboxes.get(name);
    if (!inbox) throw new Error(`No inbox was made for ${name}.`);
    return inbox.address;
  }

  // Call it just before asking the app for a mail. Mail already there does not
  // count. Times come from Agentboxd's own clock, never from this computer's.
  async watch(address: string, tokenIn: (text: string) => string | null): Promise<Watch> {
    const inbox = [...this.inboxes.values()].find((i) => i.address === address);
    if (!inbox) throw new Error(`${address} is not an inbox made for this run.`);
    const before = await this.list(inbox);
    const seen = new Set(before.map((m) => m.id));
    let since = before.reduce((t, m) => Math.max(t, after(m)), Date.parse(inbox.created_at));
    let trouble = "";
    const began = performance.now();

    return {
      next: async (ms) => {
        const timeout = Math.min(LONGEST_WAIT, Math.max(1, Math.ceil(ms / 1000)));
        // include_unscreened reads a mail as it lands, before Agentboxd's own
        // phishing check has finished. This tool asked for the mail itself, and
        // only takes a token out of it to send to the app on this computer.
        const ask = `since=${encodeURIComponent(new Date(since).toISOString())}&timeout=${timeout}&include_unscreened=true`;
        let mail: Message | null;
        try {
          mail = (await this.call("GET", `/inboxes/${inbox.id}/messages/wait?${ask}`, undefined, (timeout + 10) * 1000)).data;
          trouble = "";
        } catch (e) {
          trouble = `the Agentboxd wait call failed: ${(e as Error).message}`;
          await new Promise((r) => setTimeout(r, Math.min(1000, ms)));
          return null;
        }
        if (!mail) return null;
        since = Math.max(since, after(mail));
        if (seen.has(mail.id)) return null;
        // Agentboxd picks the link out of the mail. The whole text is the fallback.
        const found = mail.ai?.verification?.link ?? "";
        const token = tokenIn(found) ?? tokenIn(`${mail.text ?? ""}\n${mail.html ?? ""}`);
        if (!token) return null;
        this.mails.push({
          to: cut(address.split("@")[0]) + "@" + address.split("@")[1],
          from: mail.from,
          subject: mail.subject,
          link: hide(found, token),
          seconds: Math.round((performance.now() - began) / 100) / 10,
        });
        return token;
      },
      why: async () => {
        if (trouble) return trouble;
        const held = (await this.list(inbox).catch(() => [])).find((m) => !seen.has(m.id) && m.screening?.state === "held");
        return held ? `the mail came, but Agentboxd held it back (${held.screening?.reason})` : undefined;
      },
    };
  }

  // Deletes every inbox, and says how many could not be deleted.
  async close(): Promise<number> {
    const all = [...this.inboxes.entries()];
    const gone = await Promise.all(all.map(([, i]) => this.call("DELETE", `/inboxes/${i.id}`).then(() => true, () => false)));
    all.forEach(([name], n) => gone[n] && this.inboxes.delete(name));
    return this.inboxes.size;
  }

  private async list(inbox: Inbox): Promise<Message[]> {
    return (await this.call("GET", `/inboxes/${inbox.id}/messages?include_unscreened=true&limit=100`)).data ?? [];
  }

  // Errors carry Agentboxd's own code, and never the key.
  private async call(method: string, path: string, body?: unknown, ms = 20_000): Promise<any> {
    let res: Response;
    try {
      res = await fetch(this.api + path, {
        method,
        redirect: "error",
        headers: { authorization: `Bearer ${this.key}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(ms),
      });
    } catch {
      throw new Error("it did not answer");
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`status ${res.status}${data?.error?.code ? ` ${data.error.code}` : ""}`);
    return data;
  }
}

// The first moment after this message, so the wait call does not return it again.
const after = (m: Message) => Date.parse(m.created_at) + 1;

const cut = (s: string) => (s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-4)}` : "…");

function hide(link: string, token: string): string {
  for (const t of [token, encodeURIComponent(token)]) if (link.includes(t)) return link.replaceAll(t, cut(token));
  return cut(token);
}
