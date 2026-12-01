import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineError } from "../src/errors.js";
import { buildFiltergraph } from "../src/filtergraph.js";
import { getPlatform } from "../src/platforms.js";
import { parsePreset } from "../src/preset.js";
import { subtractWindows } from "../src/render.js";
import { computeTiming } from "../src/timing.js";

const minimal = {
  id: "teste",
  version: 1,
  name: "Teste",
  photo: {},
  motion: { type: "none" },
  transition: { type: "fade", duration: 0.5 },
  timing: { perPhotoMin: 1, perPhotoMax: 6 },
};

function fields(raw: unknown): Record<string, string> {
  try {
    parsePreset(raw);
  } catch (err) {
    assert.ok(err instanceof EngineError && err.code === "invalid_preset", String(err));
    return Object.fromEntries((err.details.fields as { path: string; message: string }[]).map((f) => [f.path, f.message]));
  }
  assert.fail("esperava preset inválido");
}

test("cartões: padrões novos mantêm o comportamento antigo", () => {
  const p = parsePreset({ ...minimal, branding: { intro: { role: "brand" }, between: { role: "partner" } } });
  assert.equal(p.branding!.intro!.transitionOut, null);
  assert.equal(p.branding!.intro!.secondary, null);
  assert.equal(p.branding!.between!.effect, "card");
  assert.equal(p.branding!.watermark2, null);
});

test("cartões: a duração mínima soma as transições próprias de entrada e saída", () => {
  const f = fields({
    ...minimal,
    branding: {
      between: { role: "brand", duration: 1.2, transitionIn: { type: "circleopen", duration: 0.8 } },
      intro: { role: "brand", duration: 0.9, transitionOut: { type: "wipeleft", duration: 1 } },
    },
  });
  assert.match(f["/branding/between/duration"]!, /precisa de pelo menos 1,6 s/);
  assert.match(f["/branding/between/duration"]!, /entra com uma transição de 0,8 s \("Logos › Cartão entre itens › Transição de entrada própria › Duração \(s\)"\)/);
  assert.match(f["/branding/between/duration"]!, /sai com uma transição de 0,5 s \("Transição › Duração \(s\)"\)/);
  // a abertura só tem saída
  assert.match(f["/branding/intro/duration"]!, /precisa de pelo menos 1,3 s/);
  assert.doesNotMatch(f["/branding/intro/duration"]!, /entra com/);
});

test("efeitos sobre a foto aceitam 0,6 s; logos repetidas são recusadas com explicação", () => {
  const ok = parsePreset({ ...minimal, branding: { between: { role: "alternate", effect: "overlay", duration: 0.6 } } });
  assert.equal(ok.branding!.between!.duration, 0.6);
  const f = fields({
    ...minimal,
    branding: {
      watermark: { role: "brand", position: "top-left" },
      watermark2: { role: "brand", position: "top-left" },
      outro: { role: "partner", secondary: { role: "partner" } },
    },
  });
  assert.match(f["/branding/watermark2/role"]!, /mesma logo/);
  assert.match(f["/branding/watermark2/position"]!, /mesmo canto/);
  assert.match(f["/branding/outro/secondary/role"]!, /escolha Marca/);
});

test("duração com passagens diferentes: cartão com transições próprias e efeito sobre a passagem", () => {
  // abertura (2 s) → foto → foto (passagem de logo de 1,5 s) → foto → encerramento
  const r = computeTiming({
    fps: 30, transition: 0.5, perPhotoMin: 1, perPhotoMax: 6, maxDuration: 60, mode: "fixed", requestedTotal: 12,
    photoCount: 3,
    cards: [2, 2],
    timeline: { kinds: ["card", "photo", "photo", "photo", "card"], passages: [0.8, 1.5, 0.5, 0.7] },
  });
  assert.deepEqual(r.passageFrames, [24, 45, 15, 21]);
  assert.equal(r.totalFrames, 360);
  const sum = [...r.cardFrames, ...r.photoFrames].reduce((a, b) => a + b, 0) - r.passageFrames.reduce((a, b) => a + b, 0);
  assert.equal(sum, 360, "a soma dos segmentos menos as passagens dá o total exato");
});

test("passagem longa exige fotos longas: erro claro em vez de vídeo quebrado", () => {
  assert.throws(
    () =>
      computeTiming({
        fps: 30, transition: 0.3, perPhotoMin: 0.5, perPhotoMax: 6, maxDuration: 60, mode: "fixed", requestedTotal: 3,
        photoCount: 3,
        timeline: { kinds: ["photo", "photo", "photo"], passages: [2, 0.3] },
      }),
    (err: unknown) => err instanceof EngineError && err.code === "too_many_photos" && /passagens mais longas/.test(err.message),
  );
});

test("janelas da marca d'água sem os efeitos de logo", () => {
  assert.deepEqual(
    subtractWindows([{ from: 0, to: 10 }], [{ from: 2, to: 3.5 }, { from: 6, to: 7 }]),
    [{ from: 0, to: 2 }, { from: 3.5, to: 6 }, { from: 7, to: 10 }],
  );
});

test("filtergraph: passagens com durações próprias, efeito com desfoque e logo, duas marcas d'água", () => {
  const preset = parsePreset(minimal);
  const g = buildFiltergraph({
    preset,
    platform: getPlatform("instagram_reels"),
    segments: [
      { kind: "photo", frames: 90, zoomFrom: 1, zoomTo: 1, pan: "none", focus: { x: 0.5, y: 0.5 } },
      { kind: "photo", frames: 90, zoomFrom: 1, zoomTo: 1, pan: "none", focus: { x: 0.5, y: 0.5 } },
      { kind: "photo", frames: 90, zoomFrom: 1, zoomTo: 1, pan: "none", focus: { x: 0.5, y: 0.5 } },
    ],
    transitions: ["fade", "circleopen"],
    transitionFrames: 15,
    passageFrames: [45, 15],
    total: 7,
    filterContext: { lutsDir: "/luts" },
    fontsDir: "/fonts",
    layout: { frameWidth: 1080, frameHeight: 1920, marginTop: 100, marginBottom: 100, marginSide: 50 },
    effects: [{ kind: "overlay", start: 1.5, length: 1.5, passage: 1.5, logoInput: 3, opacity: 0.8, motion: "rise", blur: true }],
    watermarks: [
      { inputIndex: 4, x: 10, y: 10, opacity: 1, windows: [{ from: 0, to: 1.5 }] },
      { inputIndex: 5, x: 900, y: 10, opacity: 1, windows: [{ from: 0, to: 1.5 }] },
    ],
  });
  assert.match(g.graph, /xfade=transition=fade:duration=1\.5:offset=1\.5/);
  assert.match(g.graph, /xfade=transition=circleopen:duration=0\.5:offset=4\[/);
  assert.match(g.graph, /trim=start=1\.5:end=3,gblur=sigma=27/);
  assert.match(g.graph, /\[3:v\]setpts=PTS\+1\.5\/TB,format=rgba,colorchannelmixer=aa=0\.8/);
  assert.match(g.graph, /enable='between\(t,1\.5,3\)'/);
  assert.match(g.graph, /\[wm0\]/);
  assert.match(g.graph, /\[wm1\]/);
});
