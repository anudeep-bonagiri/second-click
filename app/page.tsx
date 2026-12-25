"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Snapshot, TicketId, Punch as PunchRecord } from "../lib/counter";
import { SAY, type Finding } from "../lib/findings";
import type { Flaws } from "../lib/practiceApp";
import type { TicketFace } from "./ui/Ticket";
import { Gate, type GateHandle, type LeverProps, type PassResult } from "./ui/Gate";
import { Enquiry, type EnquiryHandle, type Reply } from "./ui/Enquiry";
import { makeSound, prefersStill, sleep, type Sound } from "./ui/sound";

type Counter = Snapshot & { id: string; run: string };
type Stage = "start" | "once" | "proven" | "dropped";

// The three checks in order: the hole each one looks for, the lever that closes
// it, and the requests that take the check from start to finish.
const CHECKS: { id: Finding["check"]; name: string; flaw: keyof Flaws; fix: string; steps: object[] }[] = [
  {
    id: "link-reuse",
    name: "Same link twice",
    flaw: "allowLinkReuse",
    fix: "Cancel links after use",
    steps: [
      { action: "punch", ticket: "reuse" },
      { action: "punch", ticket: "reuse" },
    ],
  },
  {
    id: "old-link-after-new",
    name: "Old link after a new one",
    flaw: "allowOldLinkAfterNew",
    fix: "Cancel old links",
    steps: [{ action: "punch", ticket: "old" }],
  },
  {
    id: "account-existence",
    name: "Which emails exist",
    flaw: "discloseAccountExistence",
    fix: "Same answer for all",
    steps: [{ action: "ask" }],
  },
];

// The practice app starts with the second hole already closed, so the three
// checks show both outcomes before any lever is pulled.
const START: Flaws = { allowLinkReuse: true, allowOldLinkAfterNew: false, discloseAccountExistence: true };

const OWASP = "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html";
const REPO = "https://github.com/anudeep-bonagiri/second-click";
// One mail from a recorded run on December 25, 2026, copied from docs/PROOF.md. The address and the token are cut short.
const MAIL = [
  ["To", "frpr…xni9@tmp.agentboxd.com"],
  ["From", "Practice app <practice-app@anudeepb.tech>"],
  ["Subject", "Second Click practice app: reset your password"],
  ["Arrived", "1.8 seconds after the request"],
  ["Link", "http://127.0.0.1:4310/reset?token=b34a…e3e4"],
];
const GONE = "The demo app restarted, so here is a new link.";
const SILENT = "The demo app did not answer. Nothing was tried.";

// What the sign board says at each stage of each check: one headline, one line.
function board(lane: number, stage: Stage, pulled: boolean): [string, string] {
  if (lane === 0) {
    if (stage === "proven") return ["The gate opened twice for one link.", "Both logins worked, so this hole is proven."];
    if (stage === "dropped") return ["The second push was refused.", "The fix works. No hole found."];
    return [
      pulled ? "Push the new link through twice." : "Push the same password reset link through twice.",
      stage === "once"
        ? "It opened, as it should the first time."
        : pulled
          ? "The fix is on: a link stops working once it is used."
          : "The gate should open once. Twice is a security hole.",
    ];
  }
  if (lane === 1) {
    if (stage === "proven") return ["The old link still opened the gate.", "A login worked through it, so this hole is proven."];
    if (stage === "dropped") return ["The old link was refused.", "It died with the newer one. No hole found."];
    return ["The newer link was used. Push the older one.", "It should be dead by now."];
  }
  if (stage === "proven") return ["The forgot page gives people away.", "The two answers differ, so this hole is proven."];
  if (stage === "dropped") return ["Both emails get the same answer.", "The fix works. No hole found."];
  return [
    "Ask the forgot page about two emails.",
    pulled ? "The fix is on: every email gets the same answer." : "Different answers tell a stranger who has an account.",
  ];
}

async function call(body: unknown): Promise<{ status: number; data: any }> {
  const res = await fetch("/api/counter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const finding0 = (snap: Counter | null, i: number) => snap?.findings.find((f) => f.check === CHECKS[i].id) ?? null;

const glide = (el: HTMLElement | null) => el?.scrollIntoView({ behavior: prefersStill() ? "auto" : "smooth" });

export default function Page() {
  const [flaws, setFlaws] = useState<Flaws>(START);
  const [snap, setSnap] = useState<Counter | null>(null);
  const [lane, setLane] = useState(0);
  // Which levers hang on their cabinet: one appears when its check first has an answer.
  const [levers, setLevers] = useState([false, false, false]);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [wire, setWire] = useState<string[]>([]);
  const [soundOn, setSoundOn] = useState(false);

  const snapRef = useRef<Counter | null>(null);
  // The run as of the last answer, which can be ahead of the screen while a gate is still moving.
  const runRef = useRef("");
  const busyRef = useRef(false);
  const flawsRef = useRef(flaws);
  const soundRef = useRef<Sound | null>(null);
  const began = useRef(false);
  const scene = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLElement>(null);
  const gate = useRef<GateHandle>(null);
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
    setLevers((was) => CHECKS.map((k, i) => was[i] || c.findings.some((f) => f.check === k.id)));
  };

  // Sign up the test account and ask for the reset links.
  const issue = useCallback(async (f: Flaws): Promise<boolean> => {
    try {
      const r = await call({ action: "issue", flaws: f });
      if (r.status !== 200 || !r.data) throw new Error("no counter");
      setNotice(null);
      setWire([`POST /api/counter issue ${r.status}`]);
      runRef.current = r.data.run;
      keep(r.data as Counter);
      return true;
    } catch {
      setNotice(SILENT);
      return false;
    }
  }, []);

  // One step of a check: one real request to the practice app. Null when there is no answer to show.
  const send = useCallback(
    async (step: object): Promise<any | null> => {
      setNotice(null);
      try {
        const r = await call({ ...step, run: runRef.current });
        if (r.status === 410) {
          if (await issue(flawsRef.current)) setNotice(GONE);
          return null;
        }
        setWire((w) => [...w, `POST /api/counter ${(step as { action: string }).action} ${r.status}`]);
        if (r.status !== 200 || !r.data) return null;
        runRef.current = r.data.run;
        return r.data;
      } catch {
        setNotice(SILENT);
        return null;
      }
    },
    [issue],
  );

  useEffect(() => {
    if (began.current) return;
    began.current = true;
    void issue(flawsRef.current);
  }, [issue]);

  async function guarded<T>(fn: () => Promise<T>): Promise<T | null> {
    if (busyRef.current || !snapRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // One pass through a gate. The answer goes on the screen when the gate calls
  // commit, which is when the die comes down.
  const pass = (ticket: "reuse" | "old") => (): Promise<PassResult | null> =>
    guarded(async () => {
      const data = await send({ action: "punch", ticket });
      const punch = data?.punch as PunchRecord | null | undefined;
      return punch ? { punch, commit: () => keep(data as Counter) } : null;
    });

  const ask = () =>
    guarded(async () => {
      const data = await send({ action: "ask" });
      if (data) keep(data as Counter);
    });

  const probe = (email: string) =>
    guarded(async () => {
      const data = await send({ action: "probe", email });
      if (!data) return null;
      const { probe: answer, ...rest } = data;
      keep(rest as Counter);
      return answer as Reply;
    });

  // A verdict stays up for a moment before the button turns into the next step, so a fast click cannot skip it.
  const [reading, setReading] = useState(false);
  const verdict = finding0(snap, lane)?.verdict;
  useEffect(() => {
    if (!verdict) return;
    setReading(true);
    const t = setTimeout(() => setReading(false), 1200);
    return () => {
      clearTimeout(t);
      setReading(false);
    };
  }, [verdict, lane, snap?.id]);

  const held = busy || moving || running;
  const finding = (i: number) => finding0(snap, i);

  // Pull a lever. The practice app changed, so new links are issued, and the
  // checks already finished are run again on it.
  function flip(i: number, fixed: boolean) {
    if (held || !snap) return;
    const next = { ...flawsRef.current, [CHECKS[i].flaw]: !fixed };
    const again = CHECKS.filter((_, j) => j !== i && finding(j)).flatMap((c) => c.steps);
    flawsRef.current = next;
    setFlaws(next);
    sound.click();
    void guarded(async () => {
      if (!(await issue(next))) return;
      for (const step of again) {
        const data = await send(step);
        if (data) keep(data as Counter);
      }
    });
  }

  function openCheck(i: number) {
    if (held) return;
    setLane(i);
    glide(scene.current);
  }

  function seeResults() {
    glide(results.current);
    results.current?.focus({ preventScroll: true });
  }

  // Every check in order, on its own gate, each step a real request.
  async function runAll() {
    if (held || !snap) return;
    const gap = prefersStill() ? 120 : 700;
    setRunning(true);
    setLane(0);
    glide(scene.current);
    if (await guarded(() => issue(flawsRef.current))) {
      await sleep(gap);
      await gate.current?.feed();
      await sleep(gap);
      await gate.current?.feed();
      await sleep(gap * 1.6);
      setLane(1);
      await sleep(gap);
      await gate.current?.feed();
      await sleep(gap * 1.6);
      setLane(2);
      await sleep(gap);
      await win.current?.push();
      await sleep(gap * 2);
      seeResults();
    }
    setRunning(false);
  }

  function startOver() {
    if (held) return;
    flawsRef.current = START;
    setFlaws(START);
    setLane(0);
    glide(scene.current);
    void guarded(async () => {
      if (await issue(START)) setLevers([false, false, false]);
    });
  }

  function toggleSound() {
    sound.setOn(!soundOn);
    if (!soundOn) sound.click();
    setSoundOn(!soundOn);
  }

  const punches = snap?.punches ?? [];
  const usesOf = (id: TicketId) => punches.filter((p) => p.ticket === id);
  const mine = usesOf(lane === 0 ? "reuse" : "old");
  const stage: Stage = verdict === "proven" ? "proven" : verdict ? "dropped" : lane === 0 && mine.length === 1 ? "once" : "start";
  const fixed = !flaws[CHECKS[lane].flaw];
  const [title, line] = board(lane, stage, fixed && levers[lane]);

  const push = () => void gate.current?.feed();
  const act: { label: string; go: () => void } = running
    ? { label: "Running all three", go: () => {} }
    : !snap
      ? { label: notice ? "Try again" : "Push the link in", go: () => void issue(flawsRef.current) }
      : stage === "proven"
        ? { label: "Turn on the fix", go: () => flip(lane, true) }
        : stage === "dropped"
          ? lane < 2
            ? { label: "Next check", go: () => openCheck(lane + 1) }
            : { label: "See the results", go: seeResults }
          : lane === 0
            ? { label: stage === "once" ? "Push it again" : "Push the link in", go: push }
            : lane === 1
              ? { label: "Push the old link in", go: push }
              : { label: "Ask about both", go: () => void win.current?.push() };

  const lever: LeverProps | null = levers[lane]
    ? { label: CHECKS[lane].fix, on: fixed, onChange: (on) => flip(lane, on) }
    : null;

  const serial = (id: TicketId) => snap?.tickets.find((t) => t.id === id)?.serial ?? null;
  const face = (id: TicketId, name: string, spots: 1 | 2): TicketFace => ({
    title: name,
    serial: serial(id),
    uses: usesOf(id),
    spots,
    stamp: stage === "proven" ? "proven" : stage === "dropped" ? "refused" : null,
  });
  const accepted = mine.filter((p) => p.loggedIn);
  const link = lane === 0 ? "Reset link" : "Older reset link";
  const ticketLabel = !snap
    ? `${link}, being issued`
    : `${link} ${serial(lane === 0 ? "reuse" : "old")}. ${
        stage === "proven"
          ? "The gate opened when it should not have. Proven."
          : stage === "dropped"
            ? "The gate refused it."
            : stage === "once"
              ? "Used once, the gate opened. Press or drag it up to push it in again."
              : "Not used yet. Press or drag it up to push it into the gate."
      }`;
  const common = { issueId: snap?.id ?? null, lever, onMoving: setMoving };

  const { tried, proven, dropped } = snap?.tally ?? { tried: 0, proven: 0, dropped: 0 };
  const log = snap?.log ?? [];

  return (
    <main>
      <div className="scene" ref={scene}>
        <header className="board">
          <p className="brand">Second Click</p>
          <nav aria-label="Settings">
            <button type="button" className="speaker" role="switch" aria-checked={soundOn} onClick={toggleSound} aria-label="Sound">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 9h4l6-5v16l-6-5H3z" fill="currentColor" />
                <path
                  d={soundOn ? "M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" : "M16 9l6 6M22 9l-6 6"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
              </svg>
            </button>
          </nav>
          <div className="sign" aria-live="polite">
            <h1>{title}</h1>
            <p>{notice ?? line}</p>
          </div>
        </header>

        {lane === 2 ? (
          <Enquiry
            {...common}
            ref={win}
            known={snap?.tickets[0].email ?? "proven.user@example.com"}
            unknown={snap?.enquiry?.unknown.email ?? "no.such.user@example.com"}
            enquiry={snap?.enquiry ?? null}
            finding={finding(2)}
            onAsk={ask}
            onProbe={probe}
          />
        ) : (
          <Gate
            {...common}
            key={lane}
            ref={gate}
            n={lane + 1}
            face={lane === 0 ? face("reuse", "Reset link", 2) : face("old", "Old link", 1)}
            behind={lane === 1 ? { title: "New link", serial: serial("newer"), uses: usesOf("newer"), spots: 1, stamp: null } : undefined}
            usesLeft={snap ? CHECKS[lane].steps.length - mine.length : 0}
            nextHole={lane === 1 || accepted.length > 0 ? 1 : 0}
            label={ticketLabel}
            onPass={pass(lane === 0 ? "reuse" : "old")}
            sound={sound}
          />
        )}

        <div className="issuer">
          <button type="button" className="push" onClick={() => !held && !reading && act.go()} aria-disabled={held || reading}>
            {act.label}
          </button>
          <p className="plate">Demo app, no real email. <a href="#yours">Test your own app</a></p>
        </div>
      </div>

      <section className="manual" ref={results} tabIndex={-1} aria-labelledby="results">
        <h2 id="results">Results</h2>
        <p className="counts">
          {tried} tried: {proven} proven, {dropped} no hole found
        </p>

        <table>
          <thead className="sr">
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {CHECKS.map((c, i) => {
              const f = finding(i);
              return (
                <tr key={c.id}>
                  <td>
                    <button type="button" className="go" onClick={() => openCheck(i)}>
                      {c.name}
                    </button>
                    {f && <p>{f.because}</p>}
                    {f?.verdict === "proven" && <p>Attacker needs first: {f.attackerNeeds}</p>}
                  </td>
                  <td>{f ? <span className={`badge ${f.verdict}`}>{SAY[f.verdict]}</span> : "not tried"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <p className="real">
          On a real app: in Lemmy 0.19.3 a used reset link still logged in. In 0.19.4, with the project&rsquo;s own fix,
          it did not.{" "}
          <a href={`${REPO}#on-a-real-app-lemmy-before-and-after-its-own-fix`} target="_blank" rel="noopener noreferrer">
            See the run
          </a>
        </p>

        <div className="again">
          <button type="button" className="run" onClick={runAll} aria-disabled={held || !snap}>
            Run all three checks
          </button>
          <button type="button" className="go" onClick={startOver}>
            Start over
          </button>
        </div>

        <div className="yours mail">
          <h3>The same check with real email</h3>
          <p>
            <b>Recorded run, December 25, 2026.</b>{" "}
            The practice app mailed its reset link to a fresh Agentboxd inbox. The tool took the link out of that mail
            and used it twice. The second login worked too, so the hole is proven.
          </p>
          <dl>
            {MAIL.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <a href={`${REPO}/blob/master/docs/PROOF.md`} target="_blank" rel="noopener noreferrer">
            See the full log
          </a>
        </div>

        <div className="yours" id="yours">
          <h3>Check your own app</h3>
          <p>One command runs the same three checks on the app on your computer, and only there.</p>
          <code>npm run check -- my-app.json</code>
          <a href={`${REPO}#check-your-own-app`} target="_blank" rel="noopener noreferrer">
            How to set it up
          </a>
        </div>

        <details>
          <summary>Request log</summary>
          <ol className="log">
            {log.map((l, i) => (
              <li key={i}>{l.text}</li>
            ))}
          </ol>
          <p>Requests this page sent, with the status that came back:</p>
          <ol className="log">
            {wire.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ol>
        </details>

        <details>
          <summary>How it works</summary>
          <p>
            Second Click tests password reset links for three known mistakes. Each push is a real request to the demo
            app, a small practice app built into this page. The only recording is the real email run, and it says so.
          </p>
          <h3>Proven, no hole found, not tested</h3>
          <p>
            A link check is proven only when a login succeeds with a password set through a link that should be dead.
            Anything short of that login is not a hole. When a check could not really be made, say because no second mail
            came, the command says not tested, and that is not a pass.
          </p>
          <p>
            The forgot page check is proven when an email with an account and one without get a different status, a
            different message, or answers at least 500 ms apart.
          </p>
          <p>A black hole in the ticket is a use the app should allow. A red one is a login that should have failed.</p>
          <h3>The fix</h3>
          <p>
            Each lever is a switch on the demo app that stands in for the real fix: cancel a link after use, cancel
            old links when a new one is sent, give every email the same answer. The second one starts switched on. Pulling
            a lever issues new links and runs the finished checks again.
          </p>
          <h3>The rules</h3>
          <p>
            Check 1: links must be &ldquo;invalidated after they have been used.&rdquo; Check 3: &ldquo;Return a
            consistent message for both existent and non-existent accounts.&rdquo; Both are quoted from OWASP. Check 2 is
            the same idea with two links: once the newer one has been used, the older one must be dead. Many apps keep an
            older link alive until then, and that is not counted.
          </p>
          <h3>The demo app</h3>
          <p>
            It runs in memory and hands each link straight to the checker, so no mail is sent or received. The two
            addresses are made up. An email you type is sent to the demo app once and is not kept.
          </p>
          <h3>Sources</h3>
          <ul className="sources">
            <Source href={OWASP}>OWASP Forgot Password Cheat Sheet</Source>
            <Source href="https://en.wikipedia.org/wiki/Edmondson_railway_ticket">Ticket shape: Edmondson railway ticket, Wikipedia</Source>
            <Source href="https://en.wikipedia.org/wiki/Automated_fare_collection">Gate order: Automated fare collection, Wikipedia</Source>
            <Source href="https://www2.city.kyoto.lg.jp/kotsu/webguide/en/tika/pop_ticket_gate_note.html">
              Refused tickets: Kyoto Municipal Subway notice
            </Source>
            <Source href="https://patents.google.com/patent/US736116A/en">Punch: US patent 736,116, 1903</Source>
          </ul>
          <p>The gate, tickets and sounds are made for this page. Type: Overpass and Overpass Mono.</p>
          <button type="button" className="go" onClick={() => glide(scene.current)}>
            Back to the gate
          </button>
        </details>
      </section>
    </main>
  );
}

function Source({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    </li>
  );
}
