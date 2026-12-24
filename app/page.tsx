"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Snapshot, TicketId, Punch as PunchRecord } from "../lib/counter";
import type { Finding } from "../lib/findings";
import type { TicketFace } from "./ui/Ticket";
import { Gate, type GateHandle, type PassResult } from "./ui/Gate";
import { Enquiry, type EnquiryHandle } from "./ui/Enquiry";
import { makeSound, prefersStill, sleep, type Sound } from "./ui/sound";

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

const CHECK_TITLES: Record<Finding["check"], string> = {
  "link-reuse": "Same reset link used again",
  "old-link-after-new": "Old link used after a newer one was sent",
  "account-existence": "Forgot page reveals which emails have accounts",
};

const OWASP = "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html";
const LANES = ["same link twice", "old link after a new one", "enquiries"];
const TABS = ["Same link twice", "Old link after new", "Which emails exist"];
const GONE = "The practice app was restarted on the server. New tickets issued, nothing counted.";
const SILENT = "The practice app did not answer. Nothing was tried.";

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
  const [soundOn, setSoundOn] = useState(false);
  const [lane, setLane] = useState(0);

  const snapRef = useRef<Counter | null>(null);
  const busyRef = useRef(false);
  const flawsRef = useRef(flaws);
  const soundRef = useRef<Sound | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const gate1 = useRef<GateHandle>(null);
  const gate2 = useRef<GateHandle>(null);
  const win = useRef<EnquiryHandle>(null);
  const sound = useMemo<Sound>(
    () => ({
      setOn: (v) => (soundRef.current ??= makeSound()).setOn(v),
      belt: (ms) => soundRef.current?.belt(ms),
      click: () => soundRef.current?.click(),
      slap: () => soundRef.current?.slap(),
      chime: () => soundRef.current?.chime(),
    }),
    [],
  );

  const keep = (c: Counter) => {
    snapRef.current = c;
    setSnap(c);
  };

  // Sign up the test account and ask for the reset links. This is the only
  // thing the page does by itself: nothing is pushed through a gate until the
  // visitor does it.
  const issue = useCallback(async (f: Flaws): Promise<Counter | null> => {
    try {
      const r = await call({ action: "issue", flaws: f });
      if (r.status !== 200 || !r.data) throw new Error("no counter");
      keep(r.data as Counter);
      return r.data as Counter;
    } catch {
      setNotice(SILENT);
      return null;
    }
  }, []);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => {});
    void issue(flawsRef.current);
  }, [issue]);

  async function guarded<T>(fn: () => Promise<T>): Promise<T | null> {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // One pass through a gate: one real request. The answer goes on the screen
  // when the gate calls commit, which is when the die comes down.
  const pass = (ticket: "reuse" | "old") => (): Promise<PassResult | null> =>
    guarded(async () => {
      const s = snapRef.current;
      if (!s) return null;
      setNotice(null);
      let r: { status: number; data: any };
      try {
        r = await call({ action: "punch", id: s.id, ticket });
      } catch {
        setNotice(SILENT);
        return null;
      }
      if (r.status === 410) {
        await issue(flawsRef.current);
        setNotice(GONE);
        return null;
      }
      const punch = r.data?.punch as PunchRecord | null;
      if (r.status !== 200 || !punch) return null;
      return { punch, commit: () => keep(r.data as Counter) };
    });

  const ask = async (): Promise<boolean> =>
    (await guarded(async () => {
      const s = snapRef.current;
      if (!s || s.enquiry) return false;
      setNotice(null);
      try {
        const r = await call({ action: "ask", id: s.id });
        if (r.status === 410) {
          await issue(flawsRef.current);
          setNotice(GONE);
          return false;
        }
        if (r.status === 200) keep(r.data as Counter);
        return r.status === 200;
      } catch {
        setNotice(SILENT);
        return false;
      }
    })) ?? false;

  const probe = (email: string) =>
    guarded(async () => {
      const s = snapRef.current;
      if (!s) return null;
      try {
        const r = await call({ action: "probe", id: s.id, email });
        if (r.status === 410) {
          await issue(flawsRef.current);
          setNotice(GONE);
          return null;
        }
        if (r.status !== 200 || !r.data?.probe) return null;
        const { probe: answer, ...rest } = r.data;
        keep(rest as Counter);
        return answer as { email: string; status: number; bodyText: string };
      } catch {
        return null;
      }
    });

  function goLane(i: number) {
    const t = trackRef.current;
    if (!t) return;
    if (t.scrollWidth > t.clientWidth + 4) t.scrollTo({ left: i * t.clientWidth, behavior: prefersStill() ? "auto" : "smooth" });
    setLane(i);
  }

  function onTrackScroll() {
    const t = trackRef.current;
    if (t && t.clientWidth) setLane(Math.round(t.scrollLeft / t.clientWidth));
  }

  // Every check in order, through the same gates, each step a real request.
  async function runAll() {
    const gap = prefersStill() ? 120 : 700;
    document.getElementById("scene")?.scrollIntoView({ behavior: prefersStill() ? "auto" : "smooth" });
    if (!(await guarded(() => issue(flawsRef.current)))) return;
    goLane(0);
    await sleep(gap);
    await gate1.current?.feed();
    await sleep(gap);
    await gate1.current?.feed();
    await sleep(gap * 1.6);
    goLane(1);
    await sleep(gap);
    await gate2.current?.feed();
    await sleep(gap * 1.6);
    goLane(2);
    await sleep(gap);
    await win.current?.push();
  }

  function flip(key: keyof Flaws, on: boolean) {
    const next = { ...flawsRef.current, [key]: on };
    flawsRef.current = next;
    setFlaws(next);
    // The practice app changed, so the old tickets no longer describe it.
    void guarded(() => issue(next));
  }

  const fresh = () => void guarded(() => issue(flawsRef.current));

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    sound.setOn(next);
    if (next) sound.click();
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
  const log = snap?.log ?? [];
  const linesFor = (c: Finding["check"]) => {
    const own = log.filter((l) => l.check === c).map((l) => l.text);
    if (!snap) return [notice ?? "asking the practice app for a reset link"];
    if (notice) return [...own, notice];
    return own;
  };
  const allFixed = !flaws.allowLinkReuse && !flaws.allowOldLinkAfterNew && !flaws.discloseAccountExistence;
  const lastLine = notice ?? (log.length ? log[log.length - 1].text : "asking the practice app for a reset link");

  const base = (id: TicketId) => {
    const x = tk(id);
    return { serial: x?.serial ?? null, issued: x ? clock(x.issuedAt) : null, email: x?.email ?? null };
  };
  const uses = (ps: PunchRecord[]) => ps.map((p) => ({ status: p.resetStatus, loggedIn: p.loggedIn, wrong: p.wrong }));
  const shortNeed = (f: Finding | null) => (f ? f.attackerNeeds.split(",")[0] : null);

  const reuseFace: TicketFace = {
    ...base("reuse"),
    title: "RESET LINK",
    prompt: !snap || reuseP.length >= 2 ? null : reuseP.length === 0 ? "PUSH UP INTO THE SLOT" : "SAME LINK: PUSH IT AGAIN",
    conditions: "single use",
    uses: uses(reuseP),
    spots: 2,
    proven: fReuse?.verdict === "proven",
    needs: shortNeed(fReuse),
    voided: reuseP.length === 2 && !reuseP[1].loggedIn,
  };
  const oldFace: TicketFace = {
    ...base("old"),
    title: "OLD LINK",
    prompt: snap && oldP.length === 0 ? "PUSH THE OLD LINK IN" : null,
    conditions: "sent first",
    uses: uses(oldP),
    spots: 1,
    proven: fOld?.verdict === "proven",
    needs: shortNeed(fOld),
    voided: oldP.length === 1 && !oldP[0].loggedIn,
  };
  const newerFace: TicketFace = {
    ...base("newer"),
    title: "NEW LINK",
    prompt: null,
    conditions: "sent second",
    uses: [],
    spots: 1,
    proven: false,
    needs: null,
    voided: false,
  };

  const reuseLabel = !snap
    ? "Reset link ticket, being issued"
    : `Reset link ${reuseFace.serial}. ${
        reuseP.length === 0
          ? "Not used yet. Press or drag it up to push it into the gate."
          : reuseP.length === 1
            ? "Used once, the gate opened. Push the same link through again."
            : fReuse?.verdict === "proven"
              ? "Used twice. The gate opened the second time. Proven."
              : "The second use was refused. Void."
      }`;
  const oldLabel = !snap
    ? "Older reset link ticket, being issued"
    : `Older reset link ${oldFace.serial}. ${
        oldP.length === 0
          ? "A newer link was sent after it. Press or drag it up to push the older one into the gate."
          : fOld?.verdict === "proven"
            ? "The gate still opened. Proven."
            : "It was refused. Void."
      }`;

  const tried = t?.tried ?? 0;
  const proved = t?.proven ?? 0;
  const dropped = t?.dropped ?? 0;
  const plate = (
    <>
      <p className="plate">
        Practice app, built into this page. No mail is sent: Agentboxd is not connected.
      </p>
      <a className="report" href="#report">
        Report
      </a>
      <button type="button" className="fresh" onClick={fresh} aria-disabled={busy}>
        New ticket
      </button>
    </>
  );
  const nextLane =
    lane === 0 && reuseP.length >= 2 ? 1 : lane === 1 && oldP.length >= 1 ? 2 : null;

  return (
    <main>
      <div className="scene" id="scene">
        <header className="board">
          <div className="board-words">
            <h1>
              <span>Push the same reset link</span> <span>through twice.</span>
            </h1>
            <p className="hook">
              If the gate opens the second time, that is a proven hole.
{" "}
              This gate is the practice app on this page and every pass is a real request.
            </p>
          </div>
          <div className="board-side">
            <p className="counts" aria-label={`${tried} tried, ${proved} proved, ${dropped} dropped`}>
              <span>
                <b>{tried}</b> tried
              </span>
              <span>
                <b className={proved > 0 ? "red" : undefined}>{proved}</b> proved
              </span>
              <span>
                <b>{dropped}</b> dropped
              </span>
            </p>
            <div className="board-tools">
              <button type="button" className="speaker" role="switch" aria-checked={soundOn} onClick={toggleSound} aria-label="Sound">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 9h4l6-5v16l-6-5H3z" fill="currentColor" />
                  {soundOn ? (
                    <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="2" />
                  ) : (
                    <path d="M16 9l6 6M22 9l-6 6" fill="none" stroke="currentColor" strokeWidth="2" />
                  )}
                </svg>
                <span>{soundOn ? "on" : "off"}</span>
              </button>
            </div>
          </div>
        </header>

        <div className="yard">
        <nav className="lanes-nav" aria-label="The three tests">
          {TABS.map((name, i) => (
            <button
              key={name}
              type="button"
              className={nextLane === i ? "ready" : undefined}
              aria-current={lane === i ? "step" : undefined}
              aria-label={`Test ${i + 1} of 3: ${LANES[i]}`}
              onClick={() => goLane(i)}
            >
              <b>{i + 1}</b>
              <span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="lanes" ref={trackRef} onScroll={onTrackScroll}>
          <Gate
            ref={gate1}
            n={1}
            sign="Same link, twice"
            rule={{ text: "Invalidated after they have been used", href: OWASP }}
            lever={{
              label: "Cancel links after use",
              on: !flaws.allowLinkReuse,
              disabled: busy,
              onChange: (on) => flip("allowLinkReuse", !on),
            }}
            face={reuseFace}
            issueId={snap?.id ?? null}
            usesLeft={snap ? 2 - reuseP.length : 0}
            nextHole={reuseP.filter((p) => p.loggedIn).length >= 1 ? 1 : 0}
            lines={linesFor("link-reuse")}
            chads={reuseP.filter((p) => p.loggedIn).map((p) => p.wrong)}
            label={reuseLabel}
            onPass={pass("reuse")}
            sound={sound}
          >
            {plate}
          </Gate>
          <Gate
            ref={gate2}
            n={2}
            sign="Old link after a new one"
            rule={{ text: "Single use and expire after an appropriate period", href: OWASP }}
            lever={{
              label: "Cancel old links",
              on: !flaws.allowOldLinkAfterNew,
              disabled: busy,
              onChange: (on) => flip("allowOldLinkAfterNew", !on),
            }}
            face={oldFace}
            behind={newerFace}
            issueId={snap?.id ?? null}
            usesLeft={snap ? 1 - oldP.length : 0}
            nextHole={0}
            lines={linesFor("old-link-after-new")}
            chads={oldP.filter((p) => p.loggedIn).map((p) => p.wrong)}
            label={oldLabel}
            onPass={pass("old")}
            sound={sound}
          >
            {plate}
          </Gate>
          <Enquiry
            ref={win}
            rule={{ text: "Return a consistent message for both existent and non-existent accounts", href: OWASP }}
            lever={{
              label: "Same answer",
              on: !flaws.discloseAccountExistence,
              disabled: busy,
              onChange: (on) => flip("discloseAccountExistence", !on),
            }}
            issueId={snap?.id ?? null}
            known={tk("reuse")?.email ?? "proven.user@homingbox.net"}
            unknown={snap?.enquiry?.unknown.email ?? "no.such.user@homingbox.net"}
            enquiry={snap?.enquiry ?? null}
            finding={fAsk}
            lines={linesFor("account-existence")}
            onAsk={ask}
            onProbe={probe}
          >
            {plate}
          </Enquiry>
        </div>
        </div>
        <p className="sr" role="status">
          {lastLine}
        </p>
      </div>

      <section className="manual" id="report">
        <div className="manual-top">
          <h2>Report</h2>
          <p className="counts-plain">
            {tried} tried, {proved} proved, {dropped} dropped
          </p>
          <button type="button" className="run" onClick={runAll} aria-disabled={busy || !snap}>
            Run all three checks
          </button>
        </div>
        <p className="key">
          Proved: the second push opened the gate and logged in. Dropped: the app refused it, so it is left out of the
          report. {allFixed ? "All three levers are on: a clean run reads 0 proved." : ""}
        </p>

        {snap && snap.findings.length > 0 ? (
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
        ) : (
          <p className="empty">No check has finished yet. Push a ticket through a gate above.</p>
        )}

        <details>
          <summary>Log of this run</summary>
          <ol className="log">
            {log.map((l, i) => (
              <li key={i} className={/^(PROVEN|DROPPED|NOT TESTED)/.test(l.text) ? "verdict-line" : undefined}>
                {l.text}
              </li>
            ))}
          </ol>
        </details>

        <details>
          <summary>The levers are the fix</summary>
          <p>
            Each lever is a switch on the practice app. Lever off, the app has that hole. Lever on stands in for the
            three line fix: cancel links after use, cancel old links when a new one is sent, give every address the
            same answer. Pulling a lever changes the app, so new tickets are issued and the counts start again.
          </p>
          <p>The practice app is a test target bundled with the tool and labelled as one.</p>
        </details>

        <details>
          <summary>What counts as proven</summary>
          <p>
            A reset link is a ticket good for one ride. A finding is marked PROVEN only when a login succeeds with a
            password set through a link that should be dead. Everything short of that login is dropped and never
            counted. Each proven row says what an attacker would need first.
          </p>
          <p>
            The forgot page check is proven when an address with an account and one without get a different status, a
            different message, or answers at least 500 ms apart.
          </p>
          <p>
            On this page the practice app runs in memory and hands each link straight to the checker. No mail is sent
            or received here. A black hole is a use the app should allow. A red hole is a second login that worked.
            The addresses on the tickets and slips are made up. An address you type at the enquiry window is sent to
            the practice app once and is not kept.
          </p>
        </details>

        <details>
          <summary>Testing your own app</summary>
          <p>
            Second Click only tests an app you own. A run is refused unless the app serves a matching token file at{" "}
            <code>/.well-known/second-click.txt</code>.
          </p>
          <p>
            The email reset path against your own real app needs an Agentboxd inbox and its wait call. It is not wired
            yet, so this page says not connected.
          </p>
          {status && (
            <ul className="status">
              <StatusRow on={status.agentboxd.connected} name="Agentboxd" what={status.agentboxd.label} />
              <StatusRow on={status.anthropic.connected} name="Claude" what={status.anthropic.label} />
            </ul>
          )}
          <p>The gates above use neither: they drive a bundled practice target directly, so the live link always works.</p>
        </details>

        <details>
          <summary>Sources</summary>
          <ul className="sources">
            <li>
              The rule on each cabinet, in its own words:{" "}
              <a href={OWASP} target="_blank" rel="noopener noreferrer">
                OWASP Forgot Password Cheat Sheet
              </a>
            </li>
            <li>
              Ticket shape, 57.2 by 31, each one numbered:{" "}
              <a href="https://en.wikipedia.org/wiki/Edmondson_railway_ticket" target="_blank" rel="noopener noreferrer">
                Edmondson railway ticket, Wikipedia
              </a>
            </li>
            <li>
              The gate&apos;s order of work, slot, belt, flaps, bin:{" "}
              <a href="https://en.wikipedia.org/wiki/Automated_fare_collection" target="_blank" rel="noopener noreferrer">
                Automated fare collection, Wikipedia
              </a>
            </li>
            <li>
              A refused ticket closes the gate with a warning sound:{" "}
              <a
                href="https://www2.city.kyoto.lg.jp/kotsu/webguide/en/tika/pop_ticket_gate_note.html"
                target="_blank"
                rel="noopener noreferrer"
              >
                Kyoto Municipal Subway, ticket gate notice
              </a>
            </li>
            <li>
              The die and the round sight opening:{" "}
              <a href="https://patents.google.com/patent/US736116A/en" target="_blank" rel="noopener noreferrer">
                US patent 736,116, Conductor&apos;s punch, 1903
              </a>
            </li>
            <li>The gate, tickets and sounds are drawn and made for this page. Type: Overpass and Overpass Mono.</li>
          </ul>
        </details>
      </section>
    </main>
  );
}

function StatusRow({ on, name, what }: { on: boolean; name: string; what: string }) {
  return (
    <li>
      <strong>{name}</strong>: not connected, key {on ? "set" : "not set"}. For {what}.
    </li>
  );
}

function clock(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
