import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { BEAT_SAMPLE_RATE as SR } from "../src/beatDetect.js";
import { ENGINE_ASSETS } from "../src/cli/paths.js";
import { buildFiltergraph } from "../src/filtergraph.js";
import { getPlatform } from "../src/platforms.js";
import { parsePreset } from "../src/preset.js";
import { planRender, renderVideo } from "../src/render.js";
import { drums } from "./synthMusic.js";

let dir: string;
let music: string;
const photos: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "corte-"));
  for (const [i, c] of [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]].entries()) {
    const f = join(dir, `f${i}.png`);
    await sharp({ create: { width: 400, height: 700, channels: 3, background: { r: c[0]!, g: c[1]!, b: c[2]! } } }).png().toFile(f);
    photos.push(f);
  }
  const x = drums(120, 12, 0.3);
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 20000), 44 + i * 2);
  music = join(dir, "bateria.wav");
  await writeFile(music, b);
});

after(() => rm(dir, { recursive: true, force: true }));

const preset = (sync: Record<string, unknown>) =>
  parsePreset({
    id: "x", version: 1, name: "x", photo: { fit: "cover" }, motion: { type: "none" },
    transition: { type: "fade", duration: 0.5 }, timing: { perPhotoMin: 1, perPhotoMax: 6, sync },
  });
const request = (sync: Record<string, unknown>, guideOnly = false) => ({
  preset: preset(sync),
  platform: { ...getPlatform("instagram_reels"), width: 270, height: 480 },
  items: photos.map((file) => ({ type: "photo" as const, file })),
  timing: { mode: "audio" as const },
  audio: { file: music, start: 0, duration: 8, guideOnly },
  assets: ENGINE_ASSETS,
  output: join(dir, `saida-${Math.random().toString(36).slice(2)}.mp4`),
  encode: { x264Preset: "ultrafast" as const, supersample: 1 },
});

test("na batida: corte seco zera as passagens; rápida usa 0,15 s; a do estilo mantém", async () => {
  const cut = await planRender(request({ every: "auto", cut: "cut" }));
  assert.equal(cut.rhythm?.synced, true);
  assert.deepEqual(cut.internal.timing.passageFrames, [0, 0, 0]);
  const fast = await planRender(request({ every: "auto", cut: "fast" }));
  assert.deepEqual(fast.internal.timing.passageFrames, [5, 5, 5]);
  const style = await planRender(request({ every: "auto", cut: "style" }));
  assert.deepEqual(style.internal.timing.passageFrames, [15, 15, 15]);
  assert.equal(cut.duration, 8);
});

test("música só como guia: vídeo sincronizado e sem faixa de áudio", async () => {
  const req = request({ every: "auto", cut: "cut", flash: true }, true);
  const r = await renderVideo(req);
  assert.equal(r.rhythm?.synced, true);
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", req.output], { encoding: "utf8" });
  assert.equal(probe.stdout.trim(), "video");
});

test("clarão: três quadros brancos que somem, em todas as trocas", () => {
  const g = buildFiltergraph({
    preset: preset({ every: "auto" }),
    platform: getPlatform("instagram_reels"),
    segments: [
      { kind: "photo", frames: 60, zoomFrom: 1, zoomTo: 1, pan: "none", focus: { x: 0.5, y: 0.5 } },
      { kind: "photo", frames: 60, zoomFrom: 1, zoomTo: 1, pan: "none", focus: { x: 0.5, y: 0.5 } },
    ],
    transitions: ["fade"],
    transitionFrames: 0,
    passageFrames: [0],
    total: 4,
    filterContext: { lutsDir: "/luts" },
    fontsDir: "/fonts",
    layout: { frameWidth: 1080, frameHeight: 1920, marginTop: 100, marginBottom: 100, marginSide: 50 },
    flashes: [2],
  });
  assert.match(g.graph, /concat=n=2/);
  assert.match(g.graph, /color=white@0\.75:t=fill:enable='between\(t,1\.9833,2\.0167\)'/);
  assert.match(g.graph, /color=white@0\.2:t=fill:enable='between\(t,2\.05,2\.0833\)'/);
});
