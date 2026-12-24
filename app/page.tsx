"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Snapshot, TicketId, Punch as PunchRecord } from "../lib/counter";
import type { Finding } from "../lib/findings";
import { TicketArt, HOLES, TICKET_W, type TicketFace } from "./ui/Ticket";
import { Punch } from "./ui/Punch";

interface Flaws {
  allowLinkReuse: boolean;
  allowOldLinkAfterNew: boolean;
  discloseAccountExistence: boolean;
}

interface Status {
  agentboxd: { connected: boolean; label: string };
  anthropic: { connected: boolean; label: string };
}

type Counter = Snapshot & { id: string };

// Where the punch is: resting off the counter, held at a card's edge, or over
// one of its holes.
type Spot = { ticket: TicketId | null; at: "rest" | "edge" | 0 | 1; closed: boolean };
const REST: Spot = { ticket: null, at: "rest", closed: false };

const CHECK_TITLES: Record<Finding["check"], string> = {
  "link-reuse": "Same reset link used again",
  "old-link-after-new": "Old link used after a newer one was sent",
  "account-existence": "Forgot page reveals which emails have accounts",
};

const OWASP = "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html";

async function call(body: unknown): Promise<{ status: number; data: any }> {
  const res = await fetch("/api/counter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

export default function Page() {
  const [flaws, setFlaws] = useState<Flaws>({
    allowLinkReuse: true,
    allowOldLinkAfterNew: true,
    discloseAccountExistence: true,
  });
  const [snap, setSnap] = useState<Counter | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [spot, setSpot] = useState<Spot>(REST);
  const [pos, setPos] = useState({ x: 0, y: 0, scale: 0.5, ready: false });
  const [sound, setSound] = useState(true);

  const snapRef = useRef<Counter | null>(null);
  const busyRef = useRef(false);
  const flawsRef = useRef(flaws);
  const soundRef = useRef(sound);
  // The run that starts by itself on load makes no sound and does not pause
  // between steps: nobody pressed anything yet, and the page should open on the result.
  const quietRef = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const ticketRefs = useRef<Partial<Record<TicketId, HTMLElement | null>>>({});
  soundRef.current = sound;

  const keep = (c: Counter) => {
    snapRef.current = c;
    setSnap(c);
  };

  const issue = useCallback(async (f: Flaws): Promise<Counter | null> => {
    try {
      const r = await call({ action: "issue", flaws: f });
      if (r.status !== 200 || !r.data) throw new Error("no counter");
      keep(r.data as Counter);
      setSpot(REST);
      return r.data as Counter;
    } catch {
      setNotice("The practice app did not answer. Nothing was tried.");
      return null;
    }
  }, []);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => {});
    // The page opens on a real run against the practice app, so the counts are
    // never an empty promise. Same requests as the button, without the sound.
    quietRef.current = true;
    run().finally(() => {
      quietRef.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Put the punch where the spot says, measured from the real ticket.
  const place = useCallback(() => {
    const main = mainRef.current;
    if (!main) return;
    const m = main.getBoundingClientRect();
    const el = ticketRefs.current[spot.ticket ?? "reuse"];
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0) return;
    const s = r.width / TICKET_W;
    const y = r.top - m.top + HOLES[0].y * s;
    let x: number;
    if (spot.at === "rest") x = r.right - m.left + 64 * s;
    else if (spot.at === "edge") x = r.right - m.left + 36 * s;
    else x = r.left - m.left + HOLES[spot.at].x * s;
    // On a phone there is no room beside the card, so the punch waits off the
    // counter and reaches in from the right edge only when a link is used.
    const parked = spot.at === "rest" && window.innerWidth < 900;
    setPos({ x, y, scale: s, ready: !parked });
  }, [spot]);

  useLayoutEffect(() => {
    place();
  }, [place, snap]);

  useEffect(() => {
    const main = mainRef.current;
    if (!main || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => place());
    ro.observe(main);
    document.fonts?.ready.then(() => place()).catch(() => {});
    return () => ro.disconnect();
  }, [place]);

  // One click of the punch: a short burst of noise, made here, no file.
  function click() {
    if (!soundRef.current || quietRef.current) return;
    try {
      const AC: typeof AudioContext =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = (audioRef.current ??= new AC());
      const n = Math.floor(ctx.sampleRate * 0.035);
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1400;
      const gain = ctx.createGain();
      gain.gain.value = 0.35;
      src.connect(hp).connect(gain).connect(ctx.destination);
      src.start();
    } catch {
      // no sound on this device
    }
  }

  // Use one link once. The request goes out when the punch reaches the card,
  // and the hole is drawn only from the answer that comes back.
  async function punchOnce(ticket: "reuse" | "old"): Promise<boolean> {
    const s = snapRef.current;
    if (!s) return false;
    const used = s.punches.filter((p) => p.ticket === ticket).length;
    if (used >= (ticket === "reuse" ? 2 : 1)) return false;
    const still = prefersStill() || quietRef.current;
    setNotice(null);
    setSpot({ ticket, at: "edge", closed: false });
    await sleep(still ? 0 : 240);
    let r: { status: number; data: any };
    try {
      r = await call({ action: "punch", id: s.id, ticket });
    } catch {
      setNotice("The practice app did not answer. Nothing was tried.");
      setSpot(REST);
      return false;
    }
    if (r.status === 410) {
      await issue(flawsRef.current);
      setNotice("The practice counter was cleared on the server. New tickets issued, nothing counted.");
      return false;
    }
    const p = r.data?.punch as PunchRecord | null;
    if (r.status !== 200 || !p) {
      setSpot(REST);
      return false;
    }
    if (p.loggedIn) {
      setSpot({ ticket, at: (p.use - 1) as 0 | 1, closed: true });
      click();
      await sleep(still ? 0 : 170);
      keep(r.data as Counter);
      if (!p.wrong) {
        await sleep(still ? 0 : 520);
        setSpot({ ticket, at: "edge", closed: false });
      }
    } else {
      keep(r.data as Counter);
      setSpot({ ticket, at: "edge", closed: false });
    }
    return true;
  }

  async function askOnce(): Promise<boolean> {
    const s = snapRef.current;
    if (!s || s.enquiry) return false;
    setNotice(null);
    try {
      const r = await call({ action: "ask", id: s.id });
      if (r.status === 410) {
        await issue(flawsRef.current);
        setNotice("The practice counter was cleared on the server. New tickets issued, nothing counted.");
        return false;
      }
      if (r.status === 200) keep(r.data as Counter);
      return r.status === 200;
    } catch {
      setNotice("The practice app did not answer. Nothing was tried.");
      return false;
    }
  }

  async function guarded(fn: () => Promise<unknown>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const tap = (ticket: "reuse" | "old") => guarded(() => punchOnce(ticket));
  const ask = () => guarded(askOnce);

  // Run: fresh tickets, then every step in order, each one a real request.
  const run = () =>
    guarded(async () => {
      const gap = quietRef.current ? 0 : prefersStill() ? 80 : 460;
      setNotice(null);
      if (!(await issue(flawsRef.current))) return;
      await sleep(gap);
      if (!(await punchOnce("reuse"))) return;
      await sleep(gap);
      if (!(await punchOnce("reuse"))) return;
      await sleep(gap);
      if (!(await punchOnce("old"))) return;
      await sleep(gap);
      await askOnce();
    });

  function flip(key: keyof Flaws, on: boolean) {
    const next = { ...flaws, [key]: on };
    flawsRef.current = next;
    setFlaws(next);
    // The practice app changed, so the old tickets no longer describe it.
    guarded(() => issue(next));
  }

  const t = snap?.tally;
  const punches = snap?.punches ?? [];
  const reuseP = punches.filter((p) => p.ticket === "reuse");
  const oldP = punches.filter((p) => p.ticket === "old");
  const tk = (id: TicketId) => snap?.tickets.find((x) => x.id === id) ?? null;
  const finding = (c: Finding["check"]) => snap?.findings.find((f) => f.check === c) ?? null;
  const fReuse = finding("link-reuse");
  const fOld = finding("old-link-after-new");
  const fAsk = finding("account-existence");
  const started = punches.length > 0 || !!snap?.enquiry;
  const allFixed =
    !flaws.allowLinkReuse && !flaws.allowOldLinkAfterNew && !flaws.discloseAccountExistence;
  const log = snap?.log ?? [];
  const lastLine = notice ?? (log.length ? log[log.length - 1].text : "issuing tickets from the practice app");

  const face = (id: TicketId): Pick<TicketFace, "uid" | "serial" | "issued" | "email"> => {
    const x = tk(id);
    return { uid: id, serial: x?.serial ?? null, issued: x ? clock(x.issuedAt) : null, email: x?.email ?? null };
  };

  const reuseFace: TicketFace = {
    ...face("reuse"),
    title: "ONE USE",
    rule: ["Works once, then expires."],
    holes: reuseP.filter((p) => p.loggedIn).map((p) => ({ wrong: p.wrong })),
    state:
      fReuse?.verdict === "proven"
        ? "PROVEN"
        : reuseP.length === 0
          ? "TAP TO PUNCH"
          : reuseP.length === 1
            ? "TAP AGAIN"
            : "",
    proven: fReuse?.verdict === "proven",
    voided: reuseP.length === 2 && !reuseP[1].loggedIn,
    guide: !snap || reuseP.length >= 2 ? null : reuseP.length,
  };
  const oldFace: TicketFace = {
    ...face("old"),
    title: "OLD LINK",
    rule: ["Not good once a newer link is sent."],
    holes: oldP.filter((p) => p.loggedIn).map((p) => ({ wrong: p.wrong })),
    state: fOld?.verdict === "proven" ? "PROVEN" : oldP.length === 0 ? "TAP TO PUNCH" : "",
    proven: fOld?.verdict === "proven",
    voided: oldP.length === 1 && !oldP[0].loggedIn,
    guide: !snap || oldP.length >= 1 ? null : 0,
  };
  const newerFace: TicketFace = {
    ...face("newer"),
    title: "NEW LINK",
    rule: ["Sent after the old one. Not used here."],
    holes: [],
    state: "",
    proven: false,
    voided: false,
    guide: null,
  };

  const e = snap?.enquiry ?? null;
  const [knownOnly, unknownOnly] = e ? differing(e.known.bodyText, e.unknown.bodyText) : [new Set<string>(), new Set<string>()];
  const statusDiffers = !!e && e.known.status !== e.unknown.status;

  return (
    <main ref={mainRef} className="office">
      <div className="left">
        <h1>
          <span>Your reset link</span> <span>should work once.</span> <span>We click twice.</span>
        </h1>
        <p className="sub">
          Second Click marks a finding proven only when the second click ends in a successful login
          with a new password. Below is a real run against the practice app built into this page.
        </p>

        <button type="button" className="run" onClick={run} disabled={busy || !snap}>
          {busy ? "Running" : started ? "Run again" : "Run all three checks"}
        </button>

        <p className="counts" aria-label={`${t?.tried ?? 0} tried, ${t?.proven ?? 0} proved, ${t?.dropped ?? 0} dropped`}>
          <span>
            <b>{t?.tried ?? 0}</b> tried
          </span>
          <span>
            <b className={`ring${t && t.proven > 0 ? " red" : ""}`}>{t?.proven ?? 0}</b> proved
          </span>
          <span>
            <b>{t?.dropped ?? 0}</b> dropped
          </span>
        </p>

        <p className="key">
          Proved: the second click logged in. Dropped: the app refused it, so it is left out of the
          report.
        </p>

        <p className={notice ? "last notice" : "last"} role="status">
          {lastLine}
        </p>

        <p className="strip">
          Practice run. These links come from the practice app built into this page. Agentboxd, the
          inbox service for testing your own app by email, is not connected.
        </p>

        <section className="sheet-log" aria-label="Log of this run">
          <h2>Log</h2>
          <ol className="log">
            {log.map((l, i) => (
              <li
                key={i}
                className={
                  [/^(PROVEN|DROPPED|NOT TESTED)/.test(l.text) ? "verdict" : "", i === log.length - 1 ? "latest" : ""]
                    .join(" ")
                    .trim() || undefined
                }
              >
                {l.text}
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="right">
        <section className="check check-reuse" aria-label={CHECK_TITLES["link-reuse"]}>
          <button
            type="button"
            className="ticket"
            ref={(el) => {
              ticketRefs.current.reuse = el;
            }}
            onClick={() => tap("reuse")}
            aria-disabled={busy || !snap || reuseP.length >= 2}
            aria-label={
              !snap
                ? "Reset link ticket, being issued"
                : `Reset link ${reuseFace.serial}. ${
                    reuseP.length === 0
                      ? "Not used yet. Press to use it once."
                      : reuseP.length === 1
                        ? "Used once. Press to use the same link again."
                        : fReuse?.verdict === "proven"
                          ? "Used twice. The second use logged in. Proven."
                          : "The second use was refused. Void."
                  }`
            }
          >
            <TicketArt {...reuseFace} />
          </button>
          <div className="cap">
            <h2>{CHECK_TITLES["link-reuse"]}</h2>
            <Calls punches={reuseP} serial={reuseFace.serial} />
            <Verdict f={fReuse} />
          </div>
        </section>

        <div className="others">
          <section className="check check-old" aria-label={CHECK_TITLES["old-link-after-new"]}>
            <div className="pair">
              <div className="ticket newer" role="img" aria-label={`Newer reset link ${newerFace.serial ?? ""}, not used`}>
                <TicketArt {...newerFace} />
              </div>
              <button
                type="button"
                className="ticket older"
                ref={(el) => {
                  ticketRefs.current.old = el;
                }}
                onClick={() => tap("old")}
                aria-disabled={busy || !snap || oldP.length >= 1}
                aria-label={
                  !snap
                    ? "Older reset link ticket, being issued"
                    : `Older reset link ${oldFace.serial}. ${
                        oldP.length === 0
                          ? "A newer link was sent after it. Press to use the older one."
                          : fOld?.verdict === "proven"
                            ? "It still logged in. Proven."
                            : "It was refused. Void."
                      }`
                }
              >
                <TicketArt {...oldFace} />
              </button>
            </div>
            <div className="cap">
              <h2>{CHECK_TITLES["old-link-after-new"]}</h2>
              <Calls punches={oldP} serial={oldFace.serial} />
              <Verdict f={fOld} />
            </div>
          </section>

          <section className="check check-ask" aria-label={CHECK_TITLES["account-existence"]}>
            <button
              type="button"
              className="slips"
              onClick={ask}
              aria-disabled={busy || !snap || !!e}
              aria-label={
                e
                  ? `Forgot page answers. With an account: ${e.known.status}, ${e.known.bodyText} Without: ${e.unknown.status}, ${e.unknown.bodyText}`
                  : "Two enquiry slips. Press to ask the forgot page about both addresses."
              }
            >
              <Slip
                head="Has an account"
                email={e?.known.email ?? tk("reuse")?.email ?? ""}
                status={e?.known.status ?? null}
                body={e?.known.bodyText ?? null}
                marked={knownOnly}
                statusDiffers={statusDiffers}
              />
              <Slip
                head="No account"
                email={e?.unknown.email ?? "no.such.user@homingbox.net"}
                status={e?.unknown.status ?? null}
                body={e?.unknown.bodyText ?? null}
                marked={unknownOnly}
                statusDiffers={statusDiffers}
              />
            </button>
            <div className="cap">
              <h2>{CHECK_TITLES["account-existence"]}</h2>
              <Verdict f={fAsk} />
              <a href={OWASP} target="_blank" rel="noopener noreferrer">
                OWASP: return a consistent message for both existent and non-existent accounts
              </a>
            </div>
          </section>
        </div>
      </div>

      <Punch x={pos.x} y={pos.y} scale={pos.scale} closed={spot.closed} ready={pos.ready} />

      <section className="sheet">
        <fieldset className="faults">
          <legend>Practice app faults</legend>
          <Toggle on={flaws.allowLinkReuse} label="link works twice" onChange={(v) => flip("allowLinkReuse", v)} />
          <Toggle on={flaws.allowOldLinkAfterNew} label="old link still works" onChange={(v) => flip("allowOldLinkAfterNew", v)} />
          <Toggle
            on={flaws.discloseAccountExistence}
            label="tells you who has an account"
            onChange={(v) => flip("discloseAccountExistence", v)}
          />
        </fieldset>
        <p className="note">
          The switches are the three line fix: turn one off to stand in for patching that hole, then
          run again. This runs against a practice target bundled with the tool, labelled as a test
          target. {allFixed ? "All three are off: a clean run should read 0 proved." : ""}
        </p>
        <button type="button" className="plain" onClick={() => setSound(!sound)} aria-pressed={sound}>
          Punch click sound: {sound ? "on" : "off"}
        </button>

        {snap && snap.findings.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Check</th>
                <th>Verdict</th>
                <th>Attacker needs first</th>
              </tr>
            </thead>
            <tbody>
              {snap.findings.map((f) => (
                <tr key={f.check}>
                  <td>
                    {CHECK_TITLES[f.check]}
                    <div className="because">{f.because}</div>
                  </td>
                  <td>
                    <span className={`badge ${f.verdict}`}>{f.verdict.replace("-", " ")}</span>
                  </td>
                  <td>{f.attackerNeeds}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <details>
          <summary>What counts as proven</summary>
          <p>
            A reset link is a ticket good for one ride. A finding is marked PROVEN only when a login
            succeeds with a password set through a link that should be dead. Everything short of
            that login is dropped and never counted. Each proven row says what an attacker would
            need first.
          </p>
          <p>
            The forgot page check is proven when an address with an account and one without get a
            different status, a different message, or answers at least 500 ms apart.
          </p>
          <p>
            On this page the practice app runs in memory and hands each link straight to the
            checker. No mail is sent or received here. A black hole is a use the app should allow. A
            red hole is a second login that worked.
          </p>
        </details>

        <details>
          <summary>Testing your own app</summary>
          <p>
            Second Click only tests an app you own. A run is refused unless the app serves a
            matching token file at <code>/.well-known/second-click.txt</code>.
          </p>
          <p>
            The email reset path against your own real app needs an Agentboxd inbox and its wait
            call. It is not wired yet, so this page says not connected.
          </p>
          {status && (
            <ul className="status">
              <StatusRow on={status.agentboxd.connected} name="Agentboxd" what={status.agentboxd.label} />
              <StatusRow on={status.anthropic.connected} name="Claude" what={status.anthropic.label} />
            </ul>
          )}
          <p>
            The run above uses neither: it drives a bundled practice target directly, so the live
            link always works.
          </p>
        </details>

        <details>
          <summary>Sources</summary>
          <ul className="sources">
            <li>
              The rule each ticket tests, in short words:{" "}
              <a href={OWASP} target="_blank" rel="noopener noreferrer">
                OWASP Forgot Password Cheat Sheet
              </a>
            </li>
            <li>
              Ticket shape, 57 by 31, each one numbered:{" "}
              <a href="https://en.wikipedia.org/wiki/Edmondson_railway_ticket" target="_blank" rel="noopener noreferrer">
                Edmondson railway ticket, Wikipedia
              </a>
            </li>
            <li>
              Punch outline, drawn for this page after{" "}
              <a href="https://patents.google.com/patent/US736116A/en" target="_blank" rel="noopener noreferrer">
                US patent 736,116, Conductor&apos;s punch, 1903
              </a>
            </li>
          </ul>
        </details>
      </section>
    </main>
  );
}

function Calls({ punches, serial }: { punches: PunchRecord[]; serial: string | null }) {
  if (punches.length === 0) return null;
  return (
    <ul className="calls">
      {punches.map((p) => (
        <li key={p.use}>
          use {p.use}: reset {serial} <b>{p.resetStatus}</b>, login <b>{p.loggedIn ? "signed in" : "refused"}</b>
        </li>
      ))}
    </ul>
  );
}

function Verdict({ f }: { f: Finding | null }) {
  if (!f) return null;
  if (f.verdict === "proven") return <p className="needs">Proven. Attacker needs: {f.attackerNeeds}</p>;
  if (f.verdict === "dropped") return <p className="needs">Dropped. {capital(f.because)}.</p>;
  return <p className="needs">Not tested. {capital(f.because)}.</p>;
}

function Slip({
  head,
  email,
  status,
  body,
  marked,
  statusDiffers,
}: {
  head: string;
  email: string;
  status: number | null;
  body: string | null;
  marked: Set<string>;
  statusDiffers: boolean;
}) {
  return (
    <span className="slip">
      <span className="slip-head">Enquiry</span>
      <span className="slip-who">{head}</span>
      <span className="slip-addr">
        {email.split("@")[0]}
        <wbr />
        {email.includes("@") ? `@${email.split("@")[1]}` : ""}
      </span>
      {body === null ? (
        <span className="slip-ans wait">tap to ask</span>
      ) : (
        <span className="slip-ans">
          <b className={statusDiffers ? "tell" : undefined}>{status}</b>{" "}
          {body.split(/\s+/).map((w, i) => (
            <span key={i}>
              <span className={marked.has(w.toLowerCase()) ? "tell" : undefined}>{w}</span>{" "}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function StatusRow({ on, name, what }: { on: boolean; name: string; what: string }) {
  return (
    <li>
      <strong>{name}</strong>: not connected, key {on ? "set" : "not set"}. For {what}.
    </li>
  );
}

// The words each answer has that the other does not.
function differing(a: string, b: string): [Set<string>, Set<string>] {
  const words = (s: string) => new Set(s.toLowerCase().split(/\s+/).filter(Boolean));
  const A = words(a);
  const B = words(b);
  return [new Set([...A].filter((w) => !B.has(w))), new Set([...B].filter((w) => !A.has(w)))];
}

function clock(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function prefersStill(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
