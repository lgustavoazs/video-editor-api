import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  approxLook,
  canonical,
  defaultsFor,
  exportPreset,
  fieldKind,
  getAt,
  newFilter,
  setAt,
  slugify,
} from "../src/editor/schemaUtil.ts";

const schema = {
  properties: {
    photo: {
      properties: {
        filters: {
          items: {
            oneOf: [
              { properties: { type: { const: "vignette" }, strength: { type: "number", default: 0.3 } } },
              { properties: { type: { const: "lut" }, file: { type: "string" } }, required: ["type", "file"] },
            ],
          },
        },
      },
    },
  },
};

describe("schema", () => {
  test("tipo de campo", () => {
    assert.equal(fieldKind({ type: "number", minimum: 0 }), "number");
    assert.equal(fieldKind({ type: "string", enum: ["a"] }), "enum");
    assert.equal(fieldKind({ type: "string", pattern: "^#[0-9a-fA-F]{6}$" }), "color");
    assert.equal(fieldKind({ type: ["object", "null"] }), "object");
  });
  test("padrões ao ligar um bloco, com papel obrigatório preenchido", () => {
    const card = {
      required: ["role"],
      properties: { role: { enum: ["brand", "partner"] }, duration: { default: 2 }, caption: { type: "string" } },
    };
    assert.deepEqual(defaultsFor(card), { role: "brand", duration: 2 });
  });
  test("filtro novo com padrões; LUT pega o primeiro arquivo", () => {
    assert.deepEqual(newFilter(schema, "vignette"), { type: "vignette", strength: 0.3 });
    assert.deepEqual(newFilter(schema, "lut", ["a.cube"]), { type: "lut", file: "a.cube" });
  });
  test("ler e trocar valor por caminho sem alterar o original", () => {
    const o = { text: { title: { size: 0.05 } } };
    const n = setAt(o, ["text", "title", "size"], 0.07);
    assert.equal(getAt(n, ["text", "title", "size"]), 0.07);
    assert.equal(o.text.title.size, 0.05);
    assert.deepEqual(setAt({ a: 1, b: 2 }, ["b"], undefined), { a: 1 });
  });
});

describe("exportar", () => {
  const base = { id: "limpo", name: "Limpo", version: 1, motion: { type: "kenburns", zoomTo: 1.1 }, letterbox: 0, text: null };
  test("herda do base e traz só os blocos diferentes", () => {
    const cur = { ...base, id: "meu", name: "Meu", motion: { zoomTo: 1.1, type: "kenburns" }, letterbox: 0.08 };
    assert.deepEqual(exportPreset(cur, base, "limpo"), { id: "meu", version: 1, name: "Meu", extends: "limpo", letterbox: 0.08 });
  });
  test("bloco desligado sai como null", () => {
    const b = { ...base, text: { title: {} } };
    const out = exportPreset({ ...b, id: "x", text: null }, b, "limpo");
    assert.equal(out.text, null);
  });
  test("comparação ignora a ordem das chaves", () => {
    assert.equal(canonical({ a: 1, b: [1, { c: 2, d: 3 }] }), canonical({ b: [1, { d: 3, c: 2 }], a: 1 }));
  });
  test("id a partir do nome", () => {
    assert.equal(slugify("Retrô Quente 2"), "retro-quente-2");
    assert.equal(slugify("!!!"), "novo-estilo");
  });
});

describe("prévia aproximada", () => {
  test("filtros viram CSS; os que não dá para imitar ficam listados", () => {
    const look = approxLook([
      { type: "color", brightness: 0.1, contrast: 1.2, saturation: 0.8, temperature: 0.5 },
      { type: "grayscale", amount: 0.5 },
      { type: "vignette", strength: 0.4 },
      { type: "grain", amount: 12 },
      { type: "lut", file: "x.cube" },
      { type: "clarity", amount: 0.5 },
    ]);
    assert.equal(look.css, "brightness(1.100) contrast(1.2) saturate(0.8) grayscale(0.5)");
    assert.equal(look.tint!.color, "rgb(255,140,40)");
    assert.equal(look.vignette, 0.4);
    assert.equal(look.grain, 12);
    assert.deepEqual(look.sampleOnly, ["lut", "clarity"]);
  });
});

import { computeTiming } from "../../../packages/engine/src/timing.ts";
import { changed, describeValue, durationFor, durationRange, fitSegment, idealPerPhoto, sampleDuration, suggestedDuration, timelineShape } from "../src/editor/schemaUtil.ts";

describe("simulador de duração (mesma regra do motor)", () => {
  const style = (branding: Record<string, unknown> | null = null) => ({
    transition: { duration: 0.6 },
    timing: { perPhotoMin: 1.5, perPhotoMax: 6 },
    branding,
  });
  const engine = (preset: ReturnType<typeof style>, photos: number, seconds: number) => {
    const s = timelineShape(preset, photos);
    const cards: number[] = [];
    const b = (preset.branding ?? {}) as Record<string, { duration: number; every?: number } | undefined>;
    if (b.intro) cards.push(b.intro.duration);
    for (let i = 0; i < Math.floor((photos - 1) / (b.between?.every ?? 3)) && b.between; i++) cards.push(b.between.duration);
    if (b.outro) cards.push(b.outro.duration);
    assert.equal(cards.length, s.cardCount);
    return computeTiming({
      photoCount: photos,
      fps: 30,
      transition: 0.6,
      perPhotoMin: 1.5,
      perPhotoMax: 6,
      maxDuration: 180,
      mode: "fixed",
      requestedTotal: seconds,
      cards,
    });
  };

  test("sem cartões: tempo por foto igual ao do motor", () => {
    const p = style();
    const fit = fitSegment(p, 6, 20);
    assert.equal(fit.kind, "ok");
    const r = engine(p, 6, 20);
    assert.ok(Math.abs((fit as { perPhoto: number }).perPhoto - r.visiblePerPhoto) < 0.05);
  });

  test("tempo ideal por foto: o do estilo ou o meio da faixa; o motor confirma", () => {
    const plain = style();
    assert.equal(idealPerPhoto(plain), 3.75); // meio de 1,5 a 6
    assert.equal(sampleDuration(plain, 9), 34.35); // 9 × 4,35 − 8 × 0,6
    const fast = { ...plain, timing: { perPhotoMin: 1.5, perPhotoMax: 6, perPhotoIdeal: 2 } };
    assert.equal(idealPerPhoto(fast), 2);
    assert.equal(sampleDuration(fast, 9), 18.6); // 9 × 2,6 − 8 × 0,6
    assert.ok(Math.abs(engine(fast, 9, 18.6).visiblePerPhoto - 2) < 0.05);
    const branded = { ...style({ intro: { duration: 2 }, outro: { duration: 2.5 }, between: { duration: 1.5, every: 3 } }), timing: fast.timing };
    const secs = sampleDuration(branded, 9);
    assert.ok(Math.abs(engine(branded, 9, secs).visiblePerPhoto - 2) < 0.05, `${secs}`);
    // fora da faixa (o servidor recusa) fica limitado à faixa
    assert.equal(idealPerPhoto({ ...plain, timing: { perPhotoMin: 4, perPhotoMax: 6, perPhotoIdeal: 2 } }), 4);
  });

  test("duração sugerida com clipes: o clipe entra com a duração própria", () => {
    const fast = { ...style(), timing: { perPhotoMin: 1.5, perPhotoMax: 6, perPhotoIdeal: 2 } };
    // 3 itens (2 fotos + clipe de 4 s): 2 × 2,6 − 2 × 0,6 + 4
    assert.equal(suggestedDuration(fast, 2, [4]), 8);
    assert.equal(suggestedDuration(fast, 0, [4, 3]), 6.4); // só clipes: 7 − 0,6
  });

  test("com cartões de abertura, entre itens e encerramento", () => {
    const p = style({ intro: { duration: 2 }, outro: { duration: 2.5 }, between: { duration: 1.5, every: 3 } });
    const fit = fitSegment(p, 10, 40);
    assert.equal(fit.kind, "ok");
    const r = engine(p, 10, 40);
    assert.ok(Math.abs((fit as { perPhoto: number }).perPhoto - r.visiblePerPhoto) < 0.05, `${JSON.stringify(fit)} x ${r.visiblePerPhoto}`);
    // a faixa bate com o motor nos dois extremos
    const range = durationRange(p, 10);
    assert.ok(Math.abs(engine(p, 10, range.min).visiblePerPhoto - 1.5) < 0.05);
    assert.ok(Math.abs(engine(p, 10, range.max).visiblePerPhoto - 6) < 0.05);
  });

  test("trecho longo encurta o vídeo; curto recusa e diz quantas fotos cabem", () => {
    const p = style();
    const long = fitSegment(p, 3, 60);
    assert.equal(long.kind, "shortened");
    assert.ok(Math.abs((long as { total: number }).total - durationFor(p, 3, 6)) < 1e-9);
    const short = fitSegment(p, 20, 15);
    assert.equal(short.kind, "too_many");
    const max = (short as { maxPhotos: number }).maxPhotos;
    assert.doesNotThrow(() => engine(p, max, 15));
    assert.throws(() => engine(p, max + 1, 15), /Fotos demais/);
  });
});

describe("voltar ao valor inicial", () => {
  test("ausente vale o padrão; objetos comparados sem ordem de chaves", () => {
    assert.equal(changed(undefined, 0.3, 0.3), false);
    assert.equal(changed(0.4, 0.3, 0.3), true);
    assert.equal(changed({ a: 1, b: 2 }, { b: 2, a: 1 }), false);
    assert.equal(changed(null, undefined), false);
  });
  test("descrição do valor para o ↺", () => {
    assert.equal(describeValue(1.5), "1,5");
    assert.equal(describeValue("cover"), "Cortar para preencher");
    assert.equal(describeValue(null), "desligado");
    assert.equal(describeValue(["fade", "wipeleft"]), "fade, wipeleft");
  });
});

describe("simulador com transições próprias e efeito de logo (Fase 3D)", () => {
  test("bate com o motor: abertura com saída própria, logo sobre a passagem, encerramento com entrada própria", () => {
    const p = {
      transition: { duration: 0.5 },
      timing: { perPhotoMin: 1, perPhotoMax: 6 },
      branding: {
        intro: { duration: 2, transitionOut: { type: "circleopen", duration: 0.8 } },
        between: { effect: "overlay", duration: 1.5, every: 2 },
        outro: { duration: 2.5, transitionIn: { type: "wipeleft", duration: 0.7 } },
      },
    };
    const fit = fitSegment(p, 5, 20);
    assert.equal(fit.kind, "ok");
    // 5 fotos: abertura → f1 → f2 ~logo~ f3 → f4 ~logo~ f5 → encerramento
    const r = computeTiming({
      photoCount: 5, fps: 30, transition: 0.5, perPhotoMin: 1, perPhotoMax: 6, maxDuration: 180, mode: "fixed", requestedTotal: 20,
      cards: [2, 2.5],
      timeline: { kinds: ["card", "photo", "photo", "photo", "photo", "photo", "card"], passages: [0.8, 0.5, 1.5, 0.5, 1.5, 0.7] },
    });
    assert.ok(Math.abs((fit as { perPhoto: number }).perPhoto - r.visiblePerPhoto) < 0.05, `${JSON.stringify(fit)} x ${r.visiblePerPhoto}`);
  });
});
