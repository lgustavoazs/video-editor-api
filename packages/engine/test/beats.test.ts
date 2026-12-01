import assert from "node:assert/strict";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BEAT_CONFIDENCE_MIN, BEAT_SAMPLE_RATE as SR, detectBeats } from "../src/beatDetect.js";
import { analyzeBeats } from "../src/beats.js";
import { EngineError } from "../src/errors.js";
import { computeTiming, planCounts } from "../src/timing.js";
import { ambient, drums, noise } from "./synthMusic.js";

test("andamento e posição das batidas em ritmos de 90 a 140 BPM", () => {
  for (const bpm of [90, 100, 120, 128, 140]) {
    const r = detectBeats(drums(bpm, 30, 0.3), SR);
    assert.ok(Math.abs(r.bpm - bpm) < 1, `${bpm} → ${r.bpm}`);
    assert.ok(r.confidence >= BEAT_CONFIDENCE_MIN, `${bpm}: confiança ${r.confidence}`);
    const period = 60 / bpm;
    const errors = r.beats.slice(1, -1).map((b) => {
      const k = Math.round((b - 0.3) / period);
      return Math.abs(b - (0.3 + k * period));
    });
    assert.ok(Math.max(...errors) < 0.015, `${bpm}: erro máximo ${Math.max(...errors)}`);
    // começo do compasso no bumbo (tempos 1 e 3: índice par a partir de 0,3 s)
    assert.equal(r.downbeat % 2, 0);
  }
});

test("sem batida clara: confiança baixa", () => {
  assert.ok(detectBeats(ambient(30), SR).confidence < BEAT_CONFIDENCE_MIN);
  assert.ok(detectBeats(noise(30), SR).confidence < BEAT_CONFIDENCE_MIN);
  assert.equal(detectBeats(new Float32Array(SR), SR).beats.length, 0, "trecho curto demais");
});

test("lê o trecho do arquivo pelo FFmpeg", async () => {
  const dir = await mkdtemp(join(tmpdir(), "batidas-"));
  const x = drums(120, 20, 0.3);
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 20000), 44 + i * 2);
  const file = join(dir, "bateria.wav");
  await writeFile(file, b);
  // trecho a partir de 1 s: a primeira batida passa a ficar em 0,3 s (1,3 - 1)
  const r = await analyzeBeats(file, 1, 12);
  assert.ok(Math.abs(r.bpm - 120) < 1);
  assert.ok(Math.abs(r.beats[0]! - 0.3) < 0.015, `primeira batida em ${r.beats[0]}`);
});

test("automático: batidas divididas por compasso, meio compasso ou batida, sem desequilíbrio", () => {
  assert.deepEqual(planCounts(32, 4, 1, 20), [8, 8, 8, 8]);
  assert.deepEqual(planCounts(29.4, 6, 1, 20), [4, 4, 6, 4, 4, 6], "7 compassos para 6 fotos ficaria desigual: meio compasso");
  assert.deepEqual(planCounts(12, 6, 1, 20), [2, 2, 2, 2, 2, 2]);
  assert.deepEqual(planCounts(7, 6, 1, 20), [1, 1, 1, 1, 1, 2]);
  assert.deepEqual(planCounts(40, 2, 1, 12), [12, 12], "respeita o máximo por foto");
});

const grid = (bpm: number, offset: number, seconds: number) => {
  const period = 60 / bpm;
  const times: number[] = [];
  for (let t = offset; t < seconds; t += period) times.push(t);
  return { times, period, downbeat: 0 };
};
const base = {
  fps: 30, transition: 0.5, perPhotoMin: 1, perPhotoMax: 8, maxDuration: 180, mode: "audio" as const,
  segment: { start: 0, end: 15, length: 15, loop: false },
};

test("fotos trocando na batida: a transição termina na batida e a última foto acaba com a música", () => {
  const r = computeTiming({ ...base, photoCount: 6, beats: { ...grid(120, 0.3, 15), every: "auto" } });
  assert.equal(r.totalFrames, 450);
  // instante em que cada foto fica inteira na tela (fim da passagem de entrada)
  let b = 0;
  const changes = r.photoFrames.slice(0, -1).map((f, i) => (b += f - (i > 0 ? r.transitionFrames : 0)));
  for (const c of changes) {
    const beat = (c / 30 - 0.3) / 0.5;
    assert.ok(Math.abs(beat - Math.round(beat)) < 0.07, `troca em ${c / 30} s fora da batida`);
  }
  assert.deepEqual(r.beatsPerPhoto, [4, 6, 4, 6, 4, 5]);
});

test("valor fixo: todas com as mesmas batidas; fotos demais: erro dizendo quantas cabem", () => {
  const r = computeTiming({ ...base, photoCount: 4, beats: { ...grid(120, 0.3, 15), every: 4 } });
  assert.deepEqual(r.beatsPerPhoto, [4, 4, 4, 4]);
  assert.ok(r.total < 15);
  assert.match(r.warnings.join(" "), /encurtado para acabar na batida/);
  assert.throws(
    () => computeTiming({ ...base, photoCount: 9, beats: { ...grid(120, 0.3, 15), every: 4 } }),
    (err: unknown) => err instanceof EngineError && err.code === "too_many_photos" && /cabem 7/.test(err.message),
  );
});
