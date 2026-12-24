"use client";

import { useEffect, useRef } from "react";
import { prefersStill } from "./sound";

// The clear chute and the chad bin at the cabinet's foot. One chad per use the
// practice app accepted: black for a use it should allow, red for one it
// should have refused. matter-js is loaded the first time a chad falls.

const YELLOW = "#F2B705";
const INK = "#14130F";
const CARD = "#FBF8EE";
const RED = "#D7191F";
const BIN_H = 50;
const CHUTE_W = 19;
const R = 6;

type Matter = typeof import("matter-js");

export function Bin({ chads, chuteTop, resetKey }: { chads: boolean[]; chuteTop: number; resetKey: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<{
    M: Matter | null;
    engine: import("matter-js").Engine | null;
    bodies: { body: import("matter-js").Body; red: boolean }[];
    raf: number;
    w: number;
    h: number;
    top: number;
  }>({ M: null, engine: null, bodies: [], raf: 0, w: 0, h: 0, top: 0 });

  const draw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const s = sim.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, s.w, s.h);
    const binTop = s.h - BIN_H;
    const cx = s.w - CHUTE_W;
    g.fillStyle = YELLOW;
    g.strokeStyle = CARD;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx, s.top);
    g.lineTo(s.w - 1, s.top);
    g.lineTo(s.w - 1, s.h - 1);
    g.lineTo(1, s.h - 1);
    g.lineTo(1, binTop);
    g.lineTo(cx, binTop);
    g.closePath();
    g.fill();
    g.stroke();
    for (const b of s.bodies) {
      g.beginPath();
      g.arc(b.body.position.x, b.body.position.y, R, 0, Math.PI * 2);
      g.fillStyle = b.red ? RED : INK;
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = INK;
      g.stroke();
    }
  };

  const build = () => {
    const s = sim.current;
    const M = s.M;
    if (!M) return;
    const engine = M.Engine.create({ enableSleeping: true });
    engine.gravity.y = 1.1;
    const st = { isStatic: true };
    const binTop = s.h - BIN_H;
    const cx = s.w - CHUTE_W;
    M.Composite.add(engine.world, [
      M.Bodies.rectangle(s.w / 2, s.h + 9, s.w + 40, 20, st),
      M.Bodies.rectangle(-9, s.h / 2, 20, s.h * 2, st),
      M.Bodies.rectangle(s.w + 9, s.h / 2, 20, s.h * 2, st),
      M.Bodies.rectangle(cx - 10, (s.top + binTop) / 2, 20, binTop - s.top, st),
      M.Bodies.rectangle(cx / 2 - 10, binTop - 10, cx, 20, st),
      // A ramp under the chute sends each chad out across the bin.
      M.Bodies.rectangle(s.w - 12, s.h - 8, 46, 12, { isStatic: true, angle: -0.5 }),
    ]);
    s.engine = engine;
    s.bodies = [];
  };

  const drop = (red: boolean) => {
    const s = sim.current;
    if (!s.M || !s.engine) return;
    const body = s.M.Bodies.circle(s.w - CHUTE_W / 2 - 1 + (Math.random() - 0.5) * 3, s.top + R + 2, R, {
      restitution: 0.5,
      friction: 0.02,
      frictionAir: 0.004,
      density: 0.002,
    });
    s.M.Composite.add(s.engine.world, body);
    s.bodies.push({ body, red });
  };

  const settle = (frames: number) => {
    const s = sim.current;
    if (!s.M || !s.engine) return;
    for (let i = 0; i < frames; i++) s.M.Engine.update(s.engine, 1000 / 60);
    draw();
  };

  const play = () => {
    const s = sim.current;
    cancelAnimationFrame(s.raf);
    let frames = 0;
    const step = () => {
      if (!s.M || !s.engine) return;
      s.M.Engine.update(s.engine, 1000 / 60);
      draw();
      frames++;
      if (frames < 300 && s.bodies.some((b) => !b.body.isSleeping)) s.raf = requestAnimationFrame(step);
    };
    s.raf = requestAnimationFrame(step);
  };

  // Size the canvas to the cabinet and redraw. Chads already in the bin are put back at rest.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const fit = () => {
      const s = sim.current;
      const r = c.getBoundingClientRect();
      if (r.width === 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      s.w = r.width;
      s.h = r.height;
      s.top = Math.max(0, Math.min(chuteTop, r.height - BIN_H - 20));
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      if (s.M) {
        const kept = s.bodies.map((b) => b.red);
        build();
        for (const red of kept) {
          drop(red);
          settle(40);
        }
        settle(200);
      }
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chuteTop]);

  // A new set of tickets empties the bin.
  useEffect(() => {
    const s = sim.current;
    cancelAnimationFrame(s.raf);
    if (s.M) build();
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    const s = sim.current;
    if (chads.length <= s.bodies.length) return;
    let gone = false;
    (async () => {
      if (!s.M) {
        const mod = await import("matter-js");
        if (gone) return;
        s.M = ((mod as unknown as { default?: Matter }).default ?? mod) as Matter;
        build();
      }
      for (let i = s.bodies.length; i < chads.length; i++) drop(chads[i]);
      if (prefersStill()) settle(300);
      else play();
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chads.length]);

  useEffect(() => () => cancelAnimationFrame(sim.current.raf), []);

  return <canvas ref={canvasRef} className="bin" aria-hidden="true" />;
}
