/** Músicas sintéticas para os testes de batida: ritmos de andamento conhecido e sons sem batida. */
import { detectBeats, BEAT_SAMPLE_RATE as SR } from "../src/beatDetect.js";

/** Ritmo sintético: bumbo nos tempos 1 e 3, caixa no 2 e 4, chimbal em colcheias, baixo e acorde de fundo. */
/** Gerador pseudoaleatório estável (mulberry32), de 0 a 1. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function drums(bpm: number, seconds: number, offset = 0.3, seed = 1, swing = 0): Float32Array {
  const r0 = rng(seed);
  const rnd = () => r0() * 2 - 1;
  const out = new Float32Array(Math.round(seconds * SR));
  const period = 60 / bpm;
  const add = (t0: number, fn: (t: number) => number, len: number) => {
    const a = Math.round(t0 * SR);
    for (let i = 0; i < len * SR && a + i < out.length; i++) if (a + i >= 0) out[a + i]! += fn(i / SR);
  };
  for (let k = 0; offset + k * period < seconds; k++) {
    const t = offset + k * period;
    if (k % 2 === 0) add(t, (x) => 0.9 * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-x * 30)) * x) * Math.exp(-x * 12), 0.3);
    else add(t, (x) => 0.5 * rnd() * Math.exp(-x * 25) + 0.3 * Math.sin(2 * Math.PI * 190 * x) * Math.exp(-x * 20), 0.2);
    add(t, (x) => 0.12 * rnd() * Math.exp(-x * 60), 0.05);
    add(t + period / 2 + swing * period, (x) => 0.08 * rnd() * Math.exp(-x * 60), 0.05);
  }
  // acorde contínuo de fundo
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    out[i]! += 0.05 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277 * t) + Math.sin(2 * Math.PI * 330 * t));
  }
  return out;
}

/** Sem batida: acordes longos com ataques lentos em instantes irregulares, e ruído. */
export function ambient(seconds: number, seed = 7): Float32Array {
  const rnd = rng(seed);
  const out = new Float32Array(Math.round(seconds * SR));
  let t = 0;
  while (t < seconds) {
    const f = 150 + rnd() * 300;
    const len = 1.5 + rnd() * 3;
    const a = Math.round(t * SR);
    for (let i = 0; i < len * SR && a + i < out.length; i++) {
      const x = i / SR;
      const env = Math.min(1, x / 0.6) * Math.exp(-x * 0.6);
      out[a + i]! += 0.2 * env * (Math.sin(2 * Math.PI * f * x) + 0.5 * Math.sin(2 * Math.PI * f * 1.5 * x));
    }
    t += 0.7 + rnd() * 2.3;
  }
  for (let i = 0; i < out.length; i++) out[i]! += 0.01 * (rnd() * 2 - 1);
  return out;
}

export function noise(seconds: number): Float32Array {
  const rnd = rng(3);
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = 0.3 * (rnd() * 2 - 1);
  return out;
}

