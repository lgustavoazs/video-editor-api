import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { EngineError } from "./errors.js";
import { runFfmpeg, summarizeFfmpegError } from "./ffmpeg.js";
import type { PlatformProfile } from "./platforms.js";
import { parsePreset, type BetweenEffect } from "./preset.js";
import { renderVideo } from "./render.js";
import { ALL_TRANSITIONS } from "./transitions.js";

/**
 * Vídeos curtos de demonstração para o editor de estilos: cada transição e cada efeito
 * do cartão entre itens, com imagens geradas aqui (sem fotos de ninguém).
 */

const W = 216;
const H = 384;
const FPS = 15;

/** Efeitos do cartão entre itens com demonstração. */
export const DEMO_EFFECTS: BetweenEffect[] = ["card", "overlay", "blurred"];

/** Nomes válidos de demonstração: as transições e "efeito-<nome>". */
export function demoNames(): string[] {
  return [...ALL_TRANSITIONS, ...DEMO_EFFECTS.map((e) => `efeito-${e}`)];
}

function svgImage(kind: "a" | "b" | "c"): Buffer {
  const palettes = {
    a: ["#ff8a3d", "#c2185b"],
    b: ["#26c6da", "#283593"],
    c: ["#9ccc65", "#2e7d32"],
  } as const;
  const [c1, c2] = palettes[kind];
  // Formas diferentes em cada imagem, para a transição ficar visível.
  const shape =
    kind === "a"
      ? `<circle cx="108" cy="170" r="62" fill="#fff" fill-opacity="0.85"/>`
      : kind === "b"
        ? `<rect x="46" y="110" width="124" height="124" rx="18" fill="#fff" fill-opacity="0.85"/>`
        : `<polygon points="108,100 178,236 38,236" fill="#fff" fill-opacity="0.85"/>`;
  const stripes = Array.from({ length: 8 }, (_, i) => `<rect x="0" y="${i * 48 + 300}" width="${W}" height="10" fill="#fff" fill-opacity="0.12"/>`).join("");
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
      `<rect width="${W}" height="${H}" fill="url(#g)"/>${stripes}${shape}</svg>`,
  );
}

const DEMO_LOGO = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="140">` +
    `<rect x="6" y="6" width="388" height="128" rx="30" fill="#ffffff"/>` +
    `<circle cx="74" cy="70" r="38" fill="#ff6a2b"/>` +
    `<rect x="132" y="46" width="230" height="20" rx="10" fill="#333"/><rect x="132" y="80" width="160" height="16" rx="8" fill="#888"/></svg>`,
);

/** Gera (uma vez) as imagens e a logo de demonstração na pasta. */
async function demoImages(dir: string): Promise<{ a: string; b: string; c: string; logo: string }> {
  await mkdir(dir, { recursive: true });
  const out = { a: join(dir, "demo-a.png"), b: join(dir, "demo-b.png"), c: join(dir, "demo-c.png"), logo: join(dir, "demo-logo.png") };
  await Promise.all([
    sharp(svgImage("a")).png().toFile(out.a),
    sharp(svgImage("b")).png().toFile(out.b),
    sharp(svgImage("c")).png().toFile(out.c),
    sharp(DEMO_LOGO).png().toFile(out.logo),
  ]);
  return out;
}

/**
 * Gera o vídeo de demonstração `name` em `output` (MP4 pequeno, sem som).
 * Transições: imagem A, a transição (0,8 s) e imagem B. Efeitos: um render real do motor.
 */
export async function renderDemo(
  name: string,
  output: string,
  assets: { lutsDir: string; fontsDir: string },
): Promise<void> {
  if (!demoNames().includes(name)) throw new EngineError("demo_not_found", `Demonstração desconhecida: ${name}`);
  const work = join(dirname(output), `.tmp-${name}-${process.pid}-${Date.now()}`);
  const images = await demoImages(work);
  const partial = `${work}.mp4`;
  try {
    if (!name.startsWith("efeito-")) {
      const res = await runFfmpeg([
        "-hide_banner", "-y", "-nostats",
        "-loop", "1", "-framerate", String(FPS), "-t", "1.2", "-i", images.a,
        "-loop", "1", "-framerate", String(FPS), "-t", "1.2", "-i", images.b,
        "-filter_complex",
        `[0:v]format=yuv420p,setsar=1[a];[1:v]format=yuv420p,setsar=1[b];[a][b]xfade=transition=${name}:duration=0.8:offset=0.4[v]`,
        "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p",
        "-threads", "1", "-movflags", "+faststart", "-an", partial,
      ]);
      if (res.code !== 0) {
        throw new EngineError("render_failed", `Falha ao gerar a demonstração ${name}`, { stderr: summarizeFfmpegError(res.stderr) });
      }
    } else {
      const effect = name.slice("efeito-".length) as BetweenEffect;
      const platform: PlatformProfile = {
        id: "demo", width: W, height: H, fps: FPS, maxDuration: 30,
        safeZone: { top: 0, bottom: 0, left: 0, right: 0 },
        logoZone: { top: 0, bottom: 0, left: 0, right: 0 },
      };
      const preset = parsePreset({
        id: "demo", version: 1, name: "Demonstração",
        photo: { fit: "cover", filters: [] },
        motion: { type: "none" },
        transition: { type: "fade", duration: 0.4 },
        timing: { perPhotoMin: 0.5, perPhotoMax: 10 },
        branding: {
          between: {
            role: "brand", effect, every: 1, width: 0.6, background: "#111111",
            duration: effect === "card" ? 1.4 : 1.5, motion: "rise",
          },
        },
      });
      await renderVideo({
        preset,
        platform,
        items: [{ type: "photo", file: images.a }, { type: "photo", file: images.b }],
        timing: { mode: "fixed", total: effect === "card" ? 3.4 : 3.2 },
        logos: [{ role: "brand", file: images.logo }],
        assets,
        output: partial,
        encode: { x264Preset: "veryfast", crf: 30, threads: 1, supersample: 1 },
      });
    }
    await mkdir(dirname(output), { recursive: true });
    await rename(partial, output);
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(partial, { force: true });
  }
}
