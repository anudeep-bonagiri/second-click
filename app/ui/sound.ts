// Every sound is made here with Web Audio, no files. Nothing plays until the
// speaker switch has been tapped.

export interface Sound {
  setOn(on: boolean): void;
  belt(ms: number): void;
  click(): void;
  slap(): void;
  chime(): void;
}

export function makeSound(): Sound {
  let ctx: AudioContext | null = null;
  let on = false;

  const noise = (ms: number, shape: (k: number) => number, type: BiquadFilterType, freq: number, gain: number, at = 0) => {
    if (!on || !ctx) return;
    const n = Math.max(1, Math.floor((ctx.sampleRate * ms) / 1000));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * shape(i / n);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(ctx.destination);
    src.start(ctx.currentTime + at);
  };

  const tone = (freq: number, at: number, ms: number) => {
    if (!on || !ctx) return;
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.01);
    g.gain.setValueAtTime(0.12, t + ms / 1000 - 0.03);
    g.gain.linearRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + ms / 1000 + 0.02);
  };

  return {
    setOn(v) {
      on = v;
      if (!v) return;
      try {
        const AC: typeof AudioContext =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx ??= new AC();
        void ctx.resume();
      } catch {
        on = false;
      }
    },
    belt: (ms) => noise(ms, (k) => 0.6 + 0.4 * Math.sin(k * 60), "bandpass", 420, 0.25),
    click: () => noise(35, (k) => Math.pow(1 - k, 3), "highpass", 1400, 0.4),
    slap: () => {
      noise(60, (k) => Math.pow(1 - k, 2), "lowpass", 600, 0.5);
      noise(50, (k) => Math.pow(1 - k, 2), "lowpass", 500, 0.35, 0.09);
    },
    chime: () => {
      tone(880, 0, 160);
      tone(622, 0.19, 240);
    },
  };
}

export function prefersStill(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}
