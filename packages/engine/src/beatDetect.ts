/**
 * Detecção de batidas por análise de sinal (sem IA, determinística).
 *
 * Arquivo sem dependências: roda no servidor e no navegador (o site usa o mesmo
 * código para desenhar as batidas na forma de onda).
 *
 * Etapas:
 * 1. Envelope de ataques: fluxo espectral (quanto a energia de cada faixa de
 *    frequência sobe de um quadro para o outro), também só nos graves.
 * 2. Andamento: autocorrelação do envelope, com preferência suave por ~120 BPM
 *    (evita escolher o dobro ou a metade do andamento).
 * 3. Batidas: programação dinâmica (Ellis, 2007): cada batida cai num ataque forte
 *    e o intervalo entre batidas fica perto do período encontrado.
 * 4. Confiança: quanto as batidas caem em ataques mais fortes que a média.
 * 5. Compasso: entre as 4 posições possíveis, a que tem os graves mais fortes.
 */

export interface BeatAnalysis {
  /** Andamento em batidas por minuto. */
  bpm: number;
  /** Intervalo entre batidas (s). */
  period: number;
  /** Instante de cada batida (s), do início do trecho analisado. */
  beats: number[];
  /** 0 a 1: abaixo de BEAT_CONFIDENCE_MIN a música não tem batida clara. */
  confidence: number;
  /** Índice (em `beats`) da primeira batida que abre um compasso de 4. */
  downbeat: number;
  /** Duração analisada (s). */
  duration: number;
}

/** Abaixo disso, a música não tem batida clara: o vídeo volta à divisão igual. */
export const BEAT_CONFIDENCE_MIN = 0.35;

/** Taxa de amostragem usada na análise (o áudio é convertido para ela). */
export const BEAT_SAMPLE_RATE = 11025;

const WINDOW = 512;
const HOP = 128;
const MIN_BPM = 50;
const MAX_BPM = 220;

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Envelopes de ataque (geral e só graves), um valor por quadro de HOP amostras. */
function onsetEnvelopes(samples: Float32Array, sampleRate: number): { all: Float64Array; low: Float64Array } {
  const frames = Math.max(0, Math.floor((samples.length - WINDOW) / HOP) + 1);
  const all = new Float64Array(frames);
  const low = new Float64Array(frames);
  const bins = WINDOW / 2;
  // graves: até ~200 Hz (bumbo e baixo marcam o começo do compasso)
  const lowBins = Math.max(2, Math.round((200 * WINDOW) / sampleRate));
  const hann = new Float64Array(WINDOW);
  for (let i = 0; i < WINDOW; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1));
  let prev = new Float64Array(bins);
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  for (let f = 0; f < frames; f++) {
    const offset = f * HOP;
    for (let i = 0; i < WINDOW; i++) {
      re[i] = samples[offset + i]! * hann[i]!;
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float64Array(bins);
    let sumAll = 0;
    let sumLow = 0;
    for (let k = 1; k < bins; k++) {
      // compressão logarítmica: sons fracos e fortes contam de forma parecida
      mag[k] = Math.log1p(100 * Math.hypot(re[k]!, im[k]!));
      const rise = mag[k]! - prev[k]!;
      if (rise > 0) {
        sumAll += rise;
        if (k <= lowBins) sumLow += rise;
      }
    }
    all[f] = f === 0 ? 0 : sumAll;
    low[f] = f === 0 ? 0 : sumLow;
    prev = mag;
  }
  return { all, low };
}

/** Tira a tendência lenta (média móvel de ~1 s) e normaliza pelo desvio padrão. */
function normalize(env: Float64Array, frameRate: number): Float64Array {
  const n = env.length;
  const half = Math.max(1, Math.round(frameRate / 2));
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + env[i]!;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    out[i] = Math.max(0, env[i]! - (prefix[b]! - prefix[a]!) / (b - a));
  }
  let mean = 0;
  for (const v of out) mean += v;
  mean /= Math.max(1, n);
  let variance = 0;
  for (const v of out) variance += (v - mean) ** 2;
  const std = Math.sqrt(variance / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] = out[i]! / std;
  return out;
}

/** Período (em quadros, fracionário) pela autocorrelação ponderada em torno de 120 BPM. */
function estimatePeriod(env: Float64Array, frameRate: number): { period: number; strength: number } {
  const n = env.length;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= Math.max(1, n);
  const centered = env.map((v) => v - mean);
  const ac = (lag: number) => {
    let s = 0;
    for (let i = lag; i < n; i++) s += centered[i]! * centered[i - lag]!;
    return s / (n - lag);
  };
  const zero = ac(0) || 1;
  const minLag = Math.max(2, Math.floor((60 * frameRate) / MAX_BPM));
  const maxLag = Math.min(n - 2, Math.ceil((60 * frameRate) / MIN_BPM));
  const raw = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1 && lag < n; lag++) raw[lag] = ac(lag) / zero;
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * frameRate) / lag;
    // preferência log-gaussiana por 120 BPM, com largura de ~1 oitava
    const weight = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.0) ** 2);
    const score = raw[lag]! * weight;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  // refino por interpolação parabólica
  const y0 = raw[best - 1] ?? raw[best]!;
  const y1 = raw[best]!;
  const y2 = raw[best + 1] ?? raw[best]!;
  const denom = y0 - 2 * y1 + y2;
  const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
  return { period: best + shift, strength: Math.max(0, raw[best]!) };
}

/** Batidas por programação dinâmica: ataques fortes, intervalos perto do período. */
function trackBeats(env: Float64Array, period: number, tightness = 100): number[] {
  const n = env.length;
  if (n === 0) return [];
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let bestPrev = -1;
    let bestValue = 0;
    for (let p = t - hi; p <= t - lo; p++) {
      if (p < 0) continue;
      const value = score[p]! - tightness * Math.log((t - p) / period) ** 2;
      if (bestPrev < 0 || value > bestValue) {
        bestValue = value;
        bestPrev = p;
      }
    }
    score[t] = env[t]! + (bestPrev >= 0 ? Math.max(0, bestValue) : 0);
    back[t] = bestPrev >= 0 && bestValue > 0 ? bestPrev : -1;
  }
  // começa da melhor pontuação no último período e volta pelo caminho
  let end = n - 1;
  for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t]! > score[end]!) end = t;
  const beats: number[] = [];
  for (let t = end; t >= 0; t = back[t]!) {
    beats.push(t);
    if (back[t]! < 0) break;
  }
  return beats.reverse();
}

/** Completa as batidas que faltam no começo, no fim e em buracos (por exemplo, numa pausa). */
function fillBeats(beats: number[], period: number, last: number): number[] {
  if (beats.length === 0) return [];
  const out: number[] = [];
  for (let t = beats[0]! - period; t >= 0; t -= period) out.unshift(t);
  for (let i = 0; i < beats.length; i++) {
    out.push(beats[i]!);
    const next = beats[i + 1];
    if (next !== undefined) {
      const gap = next - beats[i]!;
      const missing = Math.round(gap / period) - 1;
      for (let k = 1; k <= missing; k++) out.push(beats[i]! + (gap * k) / (missing + 1));
    }
  }
  for (let t = beats.at(-1)! + period; t <= last; t += period) out.push(t);
  return out;
}

/** Analisa um trecho de áudio mono. */
export function detectBeats(samples: Float32Array, sampleRate: number): BeatAnalysis {
  const duration = samples.length / sampleRate;
  const frameRate = sampleRate / HOP;
  const empty: BeatAnalysis = { bpm: 0, period: 0, beats: [], confidence: 0, downbeat: 0, duration };
  if (duration < 2) return empty;
  const { all, low } = onsetEnvelopes(samples, sampleRate);
  const env = normalize(all, frameRate);
  const { period, strength } = estimatePeriod(env, frameRate);
  if (!(period > 0)) return empty;
  const tracked = trackBeats(env, period);
  const frames = fillBeats(tracked, period, env.length - 1);
  // posição do ataque dentro do quadro: medida com ritmos sintéticos de andamento conhecido
  const toSeconds = (f: number) => (f * HOP + WINDOW / 2 + HOP) / sampleRate;

  // Confiança: força média do ataque nas batidas (o maior num raio de 2 quadros) contra a média geral.
  let mean = 0;
  for (const v of env) mean += v;
  mean /= Math.max(1, env.length);
  let onBeat = 0;
  for (const f of tracked) {
    let peak = 0;
    for (let d = -2; d <= 2; d++) peak = Math.max(peak, env[Math.round(f) + d] ?? 0);
    onBeat += peak;
  }
  onBeat /= Math.max(1, tracked.length);
  const salience = mean > 0 ? onBeat / mean : 0;
  const coverage = tracked.length / Math.max(1, frames.length);
  // A periodicidade do envelope (autocorrelação) pesa mais; a força dos ataques nas batidas completa.
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const confidence = (0.7 * clamp((strength - 0.08) / 0.32) + 0.3 * clamp((salience - 5) / 8)) * clamp(coverage * 1.25);

  // Compasso: posição (0 a 3) com os graves mais fortes.
  const lowNorm = normalize(low, frameRate);
  const sums = [0, 0, 0, 0];
  frames.forEach((f, i) => {
    let peak = 0;
    for (let d = -2; d <= 2; d++) peak = Math.max(peak, lowNorm[Math.round(f) + d] ?? 0);
    sums[i % 4]! += peak;
  });
  const downbeat = sums.indexOf(Math.max(...sums));

  const periodSeconds = (period * HOP) / sampleRate;
  return {
    bpm: Math.round((60 / periodSeconds) * 10) / 10,
    period: periodSeconds,
    beats: frames.map(toSeconds).filter((t) => t >= 0 && t <= duration),
    confidence: Math.round(confidence * 100) / 100,
    downbeat,
    duration,
  };
}
