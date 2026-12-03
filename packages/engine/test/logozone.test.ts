import { test } from "node:test";
import assert from "node:assert/strict";
import { getPlatform, parsePreset, watermarkPosition, zoneForEdge } from "../src/index.js";

const size = { width: 170, height: 170 };

test("distância da borda: Post comum é o padrão, com margem extra de 1,5%", () => {
  const p = parsePreset({
    id: "t", version: 1, name: "T", photo: {}, motion: { type: "none" },
    transition: { type: "fade", duration: 0.5 }, timing: { perPhotoMin: 1, perPhotoMax: 6 },
    branding: { watermark: { role: "brand" } },
  });
  assert.equal(p.branding?.watermark?.edge, "post");
  assert.equal(p.branding?.watermark?.margin, 0.015);
});

test("Reels: Post comum fica mais perto das bordas que a zona de anúncios", () => {
  const reels = getPlatform("instagram_reels");
  const m = 0.015 * 1080; // 16,2 px
  const post = watermarkPosition(reels, { position: "top-right", edge: "post", margin: 0.015 }, size);
  assert.equal(post.x, 1080 - 170 - 0.03 * 1080 - m);
  assert.equal(post.y, 0.12 * 1920 + m);
  const bottom = watermarkPosition(reels, { position: "bottom-left", edge: "post", margin: 0.015 }, size);
  assert.equal(bottom.x, 0.03 * 1080 + m);
  assert.equal(bottom.y, 1920 - 170 - 0.18 * 1920 - m); // logo termina a 18% da base + margem
  const safe = watermarkPosition(reels, { position: "bottom-left", edge: "safe", margin: 0.015 }, size);
  assert.equal(safe.y, 1920 - 170 - 0.35 * 1920 - m); // como antes (anúncio)
  const edge = watermarkPosition(reels, { position: "top-left", edge: "edge", margin: 0.015 }, size);
  assert.deepEqual(edge, { x: m, y: m });
});

test("barra de cinema maior que a zona: a logo fica fora da barra", () => {
  const feed = getPlatform("instagram_feed");
  const bar = Math.round(0.07 * 1350);
  const pos = watermarkPosition(feed, { position: "top-right", edge: "post", margin: 0 }, size, bar);
  assert.equal(pos.y, bar);
});

test("zona por plataforma", () => {
  assert.deepEqual(zoneForEdge(getPlatform("tiktok"), "post"), { top: 0.07, bottom: 0.2, left: 0.03, right: 0.03 });
  assert.deepEqual(zoneForEdge(getPlatform("youtube_shorts"), "post"), { top: 0.1, bottom: 0.2, left: 0.03, right: 0.03 });
  assert.deepEqual(zoneForEdge(getPlatform("instagram_feed"), undefined), { top: 0.04, bottom: 0.04, left: 0.04, right: 0.04 });
});
