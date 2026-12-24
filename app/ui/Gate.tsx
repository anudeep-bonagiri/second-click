"use client";

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Punch } from "../../lib/counter";
import { TicketArt, HOLES, TICKET_W, TICKET_H, HOLE_R, type TicketFace } from "./Ticket";
import { prefersStill, sleep, type Sound } from "./sound";

export interface GateHandle {
  // Push the link through once, the same way a tap on the ticket does.
  feed(): Promise<void>;
}

export interface PassResult {
  punch: Punch;
  // Puts the answer on the screen. Called when the die has come down.
  commit(): void;
}

export interface LeverProps {
  label: string;
  on: boolean;
  onChange(on: boolean): void;
}

interface Props {
  n: number;
  // The fix. Hangs on the cabinet once this check has an answer.
  lever: LeverProps | null;
  face: TicketFace;
  behind?: TicketFace;
  issueId: string | null;
  usesLeft: number;
  nextHole: 0 | 1;
  label: string;
  onPass(): Promise<PassResult | null>;
  // True while the ticket is out of the hand.
  onMoving(moving: boolean): void;
  sound: Sound;
}

type Pos = { x: number; y: number; r: number };
type Geo = { tw: number; th: number; slotX: number; slotY: number; portX: number; portY: number; portCY: number; home: Pos; capY: number };

const linear = (k: number) => k;
const inOut = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
const outBack = (k: number) => 1 + 2.4 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2);
const STUB_W = 96;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export const Gate = forwardRef<GateHandle, Props>(function Gate(props, ref) {
  const { n, lever, face, behind, issueId, label, sound } = props;
  const live = useRef(props);
  live.current = props;

  const laneRef = useRef<HTMLElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const dieRef = useRef<HTMLElement>(null);

  const geo = useRef<Geo | null>(null);
  const pos = useRef<Pos>({ x: 0, y: 0, r: 0 });
  const phase = useRef<"hand" | "drag" | "busy">("hand");
  const raf = useRef(0);
  const ending = useRef<(() => void) | null>(null); // ends the glide in progress, so nobody waits for one that was cut short
  const shutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef({ id: -1, dx: 0, dy: 0, moved: 0, lastY: 0, lastT: 0, vy: 0 });

  const [gate, setGate] = useState<"shut" | "open" | "shudder">("shut");
  const [beyond, setBeyond] = useState(false);
  const [belt, setBelt] = useState(false);
  const [out, setOut] = useState(false);

  const apply = () => {
    const g = geo.current;
    if (!g) return;
    const p = pos.current;
    if (mainRef.current)
      mainRef.current.style.transform = `translate3d(${p.x - g.tw / 2}px, ${p.y - g.th / 2 - g.slotY}px, 0) rotate(${p.r}deg)`;
    if (copyRef.current)
      copyRef.current.style.transform = `translate3d(${p.x - g.tw / 2 - g.portX}px, ${p.y - g.th / 2 - g.portY}px, 0) rotate(${p.r}deg)`;
  };

  const measure = () => {
    const lane = laneRef.current;
    const slot = slotRef.current;
    const port = portRef.current;
    if (!lane || !slot || !port) return;
    const L = lane.getBoundingClientRect();
    if (L.width === 0) return;
    const s = slot.getBoundingClientRect();
    const p = port.getBoundingClientRect();
    // Lane 2 holds two links side by side: the old one to push and the newer one's stub.
    const stub = live.current.behind ? STUB_W + 8 : 0;
    // The ticket goes in short edge first, so it is as wide as the slot allows.
    const tw = Math.floor(Math.min(300, ((s.width - 4) * TICKET_W) / TICKET_H, L.width - 16 - stub));
    const homeX = stub ? (L.width - tw - stub) / 2 + tw / 2 : L.width / 2;
    const th = (tw * TICKET_H) / TICKET_W;
    const slotX = s.left + s.width / 2 - L.left;
    const slotY = s.top + s.height / 2 - L.top;
    geo.current = {
      tw,
      th,
      slotX,
      slotY,
      portX: p.left + port.clientLeft - L.left,
      portY: p.top + port.clientTop - L.top,
      portCY: p.top + p.height / 2 - L.top,
      home: { x: homeX, y: L.height - th / 2, r: 0 },
      capY: slotY + tw / 2 - 4,
    };
    lane.style.setProperty("--tw", `${tw}px`);
    lane.style.setProperty("--th", `${th}px`);
    lane.style.setProperty("--bx", `${homeX + tw / 2 + 8}px`);
    lane.style.setProperty("--clip", `${slotY}px`);
    lane.style.setProperty("--die", `${((HOLE_R * 2) / TICKET_W) * tw}px`);
    // The die comes down where the hole is, left of the ticket's middle.
    lane.style.setProperty("--die-x", `${((HOLES[0].y - TICKET_H / 2) / TICKET_W) * tw}px`);
    if (phase.current === "hand") {
      pos.current = { ...geo.current.home };
    }
    apply();
  };

  const stop = () => {
    cancelAnimationFrame(raf.current);
    ending.current?.();
  };

  const tween = (to: Pos, ms: number, ease: (k: number) => number) =>
    new Promise<void>((resolve) => {
      stop();
      const from = { ...pos.current };
      if (ms <= 0 || prefersStill()) {
        pos.current = { ...to };
        apply();
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(late);
        if (ending.current === done) ending.current = null;
        resolve();
      };
      ending.current = done;
      // A hidden tab gets no frames. Arrive anyway.
      const late = setTimeout(() => {
        cancelAnimationFrame(raf.current);
        pos.current = { ...to };
        apply();
        done();
      }, ms + 400);
      const t0 = performance.now();
      const step = (t: number) => {
        const k = clamp((t - t0) / ms, 0, 1);
        const e = ease(k);
        pos.current = {
          x: from.x + (to.x - from.x) * e,
          y: from.y + (to.y - from.y) * e,
          r: from.r + (to.r - from.r) * e,
        };
        apply();
        if (k < 1) raf.current = requestAnimationFrame(step);
        else done();
      };
      raf.current = requestAnimationFrame(step);
    });

  useLayoutEffect(() => {
    measure();
    const lane = laneRef.current;
    if (!lane) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(lane);
    document.fonts?.ready.then(() => measure()).catch(() => {});
    return () => {
      ro.disconnect();
      stop();
      if (shutTimer.current) clearTimeout(shutTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new ticket feeds out of the issuing slot: 400 ms, overshoots, settles.
  useLayoutEffect(() => {
    if (!issueId) return;
    if (shutTimer.current) clearTimeout(shutTimer.current);
    setGate("shut");
    setBeyond(false);
    setBelt(false);
    measure();
    const g = geo.current;
    if (!g) return;
    phase.current = "busy";
    pos.current = { x: g.home.x, y: g.home.y + g.th * 0.8, r: 0 };
    apply();
    setOut(true);
    tween(g.home, 400, outBack).then(() => {
      phase.current = "hand";
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issueId]);

  async function feed(fromHand: boolean) {
    live.current.onMoving(true);
    try {
      await run(fromHand);
    } finally {
      phase.current = "hand";
      live.current.onMoving(false);
    }
  }

  async function run(fromHand: boolean) {
    const g = geo.current;
    if (!g || live.current.usesLeft <= 0 || !live.current.issueId) {
      if (g) await tween(g.home, 260, outBack);
      return;
    }
    phase.current = "busy";
    if (shutTimer.current) clearTimeout(shutTimer.current);
    setGate("shut");
    const still = prefersStill();
    if (fromHand) await tween({ x: g.slotX, y: g.capY, r: -90 }, 280, inOut);
    // The belt takes it. It stops behind the window and waits there for the real answer.
    const depth = g.slotY - g.portCY + ((TICKET_W - HOLES[live.current.nextHole].x) / TICKET_W) * g.tw;
    setBelt(true);
    sound.belt(330);
    const asked = live.current.onPass().catch(() => null);
    await tween({ x: g.slotX, y: g.slotY - depth + g.tw / 2, r: -90 }, 330, linear);
    const res = await asked;
    setBelt(false);
    if (!res) {
      await tween(g.home, 300, outBack);
      return;
    }
    if (res.punch.loggedIn) {
      // The die drops: one click, 60 ms. The hole is drawn from the answer.
      if (!still) dieRef.current?.animate(
        [
          { transform: "translate(-50%, -50%) scale(2.6)", opacity: 0 },
          { transform: "translate(-50%, -50%) scale(1)", opacity: 1, offset: 0.25 },
          { transform: "translate(-50%, -50%) scale(1)", opacity: 1, offset: 0.7 },
          { transform: "translate(-50%, -50%) scale(2.2)", opacity: 0 },
        ],
        { duration: 240, easing: "linear" },
      );
      await sleep(still ? 0 : 60);
      sound.click();
      res.commit();
      await sleep(still ? 0 : 200);
      if (res.punch.wrong) setBeyond(true);
      setGate("open");
      sound.slap();
      await sleep(still ? 0 : 140);
      await tween(g.home, 440, outBack);
      // A pass the app should allow shuts behind you after a second. One it
      // should have refused stays open on what is beyond it.
      if (!res.punch.wrong) shutTimer.current = setTimeout(() => setGate("shut"), 1000);
    } else {
      res.commit();
      setGate("shudder");
      sound.chime();
      await tween(g.home, 190, outBack);
      shutTimer.current = setTimeout(() => setGate("shut"), 500);
    }
  }

  useImperativeHandle(ref, () => ({
    feed: async () => {
      // A new link may still be on its way out of the slot.
      for (let i = 0; i < 20 && phase.current !== "hand"; i++) await sleep(60);
      if (phase.current === "hand") await feed(true);
    },
  }));

  function down(e: React.PointerEvent<HTMLButtonElement>) {
    const g = geo.current;
    if (!g || phase.current !== "hand" || live.current.usesLeft <= 0 || e.button > 0) return;
    const L = laneRef.current!.getBoundingClientRect();
    stop();
    phase.current = "drag";
    drag.current = {
      id: e.pointerId,
      dx: e.clientX - L.left - pos.current.x,
      dy: e.clientY - L.top - pos.current.y,
      moved: 0,
      lastY: e.clientY,
      lastT: e.timeStamp,
      vy: 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function move(e: React.PointerEvent<HTMLButtonElement>) {
    const g = geo.current;
    const d = drag.current;
    if (!g || phase.current !== "drag" || e.pointerId !== d.id) return;
    const L = laneRef.current!.getBoundingClientRect();
    const rx = e.clientX - L.left - d.dx;
    const ry = e.clientY - L.top - d.dy;
    d.moved = Math.max(d.moved, Math.hypot(rx - g.home.x, ry - g.home.y));
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.vy = 0.6 * d.vy + 0.4 * ((e.clientY - d.lastY) / dt);
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    // The closer to the slot, the more the ticket turns short edge first and lines up with it.
    const k = clamp((g.home.y - ry) / (g.home.y - g.capY), 0, 1);
    const turn = inOut(clamp(k / 0.8, 0, 1));
    pos.current = {
      x: clamp(rx + (g.slotX - rx) * turn, g.tw * 0.3, L.width - g.tw * 0.3),
      y: clamp(ry, g.capY, g.home.y + 24),
      r: -90 * turn,
    };
    apply();
    if (k >= 1) {
      release(e);
      void feed(false);
    }
  }

  function release(e: React.PointerEvent<HTMLButtonElement>) {
    try {
      e.currentTarget.releasePointerCapture(drag.current.id);
    } catch {
      // already released
    }
    drag.current.id = -1;
  }

  function up(e: React.PointerEvent<HTMLButtonElement>) {
    const g = geo.current;
    const d = drag.current;
    if (!g || phase.current !== "drag" || e.pointerId !== d.id) return;
    release(e);
    // A tap is handled by the click that follows. A flick upward is a push.
    if (d.moved < 8) {
      phase.current = "hand";
      return;
    }
    if (d.vy < -0.45 || pos.current.y < (g.home.y + g.capY) / 2) {
      void feed(true);
      return;
    }
    phase.current = "busy";
    tween(g.home, 320, outBack).then(() => {
      phase.current = "hand";
    });
  }

  function click() {
    if (phase.current !== "hand" || drag.current.moved >= 8) {
      drag.current.moved = 0;
      return;
    }
    void feed(true);
  }

  const spent = props.usesLeft <= 0;

  return (
    <section ref={laneRef} className="lane" aria-label={`Check ${n} of 3`}>
      <div className="gateline">
        <div className="cab left">
          <CheckNumber n={n} />
          {lever && <Lever {...lever} />}
        </div>

        <div className={`passage ${gate}${beyond ? " beyond" : ""}`} aria-hidden="true">
          <b className="word">{beyond && n === 1 ? "Open again" : "Open"}</b>
          <i className="flap fl">Clo</i>
          <i className="flap fr">sed</i>
        </div>

        <div className="cab right" aria-hidden="true">
          <div className={`port${belt ? " rolling" : ""}`} ref={portRef}>
            <span>Insert link</span>
            <div className="tk copy" ref={copyRef} style={{ visibility: out ? "visible" : "hidden" }}>
              <TicketArt {...face} bare />
            </div>
            <i className="die" ref={dieRef} />
          </div>
          <div className="slot" ref={slotRef} />
          <i className={`arrow${spent || !issueId ? " off" : ""}`} />
        </div>
      </div>

      <div className="handclip">
        {behind && (
          <div
            className="stub"
            role="img"
            aria-label={`Newer reset link ${behind.serial ?? ""}, sent after the old one. It stays in the hand.`}
            style={{ visibility: out ? "visible" : "hidden" }}
          >
            <b>{behind.title}</b>
            <span>{behind.serial}</span>
          </div>
        )}
        <button
          type="button"
          className="tk main"
          ref={mainRef}
          style={{ visibility: out ? "visible" : "hidden" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onClick={click}
          aria-disabled={spent || !issueId}
          aria-label={label}
        >
          <TicketArt {...face} />
        </button>
      </div>
    </section>
  );
});

export function CheckNumber({ n }: { n: number }) {
  return (
    <p className="num">
      Check <b>{n}</b> of 3
    </p>
  );
}

export function Lever({ label, on, onChange }: LeverProps) {
  return (
    <button type="button" role="switch" aria-checked={on} className="lever" onClick={() => onChange(!on)}>
      <span>{label}</span>
      <span className="lever-track" aria-hidden="true">
        <i>{on ? "On" : "Off"}</i>
      </span>
    </button>
  );
}
