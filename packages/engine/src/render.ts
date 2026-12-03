import { access, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { EngineError } from "./errors.js";
import { displaySize, isHdr, MAX_CLIP_SIDE, MAX_CLIPS, resolveClipRange, type ClipRangeInput } from "./clip.js";
import {
  availableFilters,
  parseBench,
  probe,
  probeClip,
  runFfmpeg,
  summarizeFfmpegError,
  type BenchStats,
  type ClipInfo,
} from "./ffmpeg.js";
import {
  buildFiltergraph,
  panDirection,
  segmentStarts,
  zoomRange,
  type LogoEffect,
  type Segment,
  type WatermarkLayer,
} from "./filtergraph.js";
import { zoneForEdge, type PlatformProfile } from "./platforms.js";
import { coverLoss, prepareCard, preparePhoto, prepareWatermark, resolveFit, type Focus } from "./prepare.js";
import { cardTransitionOf, type BetweenConfig, type CardConfig, type LogoRole, type Preset, type WatermarkConfig } from "./preset.js";
import {
  charsPerLine,
  cleanText,
  MAX_CAPTION_LENGTH,
  MAX_TITLE_LENGTH,
  wrapText,
  type TextLayout,
} from "./text.js";
import { analyzeBeats, BEAT_CONFIDENCE_MIN } from "./beats.js";
import {
  computeTiming,
  resolveAudioSegment,
  type AudioSegmentInput,
  type BeatGrid,
  type SegmentKind,
  type TimingResult,
} from "./timing.js";
import { assertTransitionsSupported, pickTransitions, type TransitionName } from "./transitions.js";

export const MAX_ITEMS = 30;
/** Aproximação máxima do enquadramento de um item. */
export const MAX_ITEM_ZOOM = 4;

export interface RenderItem extends ClipRangeInput {
  type: "photo" | "clip";
  file: string;
  /** Ponto de interesse (0 a 1 em cada eixo), usado no corte. */
  focus?: Focus;
  /**
   * Aproximação do enquadramento, de 1 (sem zoom) a 4: mostra uma área menor da foto ou do
   * clipe, centrada no ponto de interesse. Acima de 1 força o corte, mesmo em estilos que
   * mostram a foto inteira.
   */
  zoom?: number;
  /** Legenda exibida sobre o item, se o preset tiver estilo de legenda. */
  caption?: string;
  /** Só clipes: mistura o som original do clipe à música. Padrão: false (mudo). */
  keepAudio?: boolean;
  /** Só clipes: volume do som original, de 0 a 2. Padrão: 1. */
  volume?: number;
}

/** O que o planejamento precisa: tudo do pedido, menos a saída e os ajustes de encode. */
export interface PlanRequest {
  items: RenderItem[];
  preset: Preset;
  platform: PlatformProfile;
  timing: { mode: "audio" | "fixed"; total?: number };
  /**
   * Música. Com `guideOnly`, ela só define a duração e as batidas: o vídeo sai sem ela
   * (para adicionar a música na hora de postar, pela própria rede social).
   */
  audio?: { file: string; guideOnly?: boolean } & AudioSegmentInput;
  logos?: { role: LogoRole; file: string }[];
  /** Troca o texto dos cartões de logo neste vídeo ("" tira o texto). */
  cardCaptions?: Partial<Record<CardSlot, string>>;
  title?: string;
  /** Pastas de recursos do motor. */
  assets: { lutsDir: string; fontsDir: string };
}

export interface RenderRequest extends PlanRequest {
  output: string;
  /** Ajustes de encode, usados em medições. */
  /** `threads` limita as threads de filtros e do codificador (padrão: `defaultThreads()`). */
  encode?: { x264Preset?: string; crf?: number; supersample?: number; threads?: number };
  /** Recebe o progresso de 0 a 1 durante o render. */
  onProgress?: (fraction: number) => void;
  /** Plano já calculado por `planRender` (evita sondar os arquivos de novo). */
  plan?: RenderPlan;
}

export interface RenderResult {
  output: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  itemCount: number;
  /** Enquadramento efetivo de cada item, na ordem recebida. */
  fits: ("cover" | "contain")[];
  /** Detalhes de cada clipe usado, na ordem em que aparecem. */
  clips: { item: number; start: number; end: number; hdr: boolean; keptAudio: boolean }[];
  /** Transição usada em cada passagem da linha do tempo. */
  transitions: string[];
  audioSegment?: { start: number; end: number; looped: boolean };
  timing: TimingResult;
  /** Sincronia com a música (quando o estilo pede). */
  rhythm?: RhythmInfo;
  warnings: string[];
  stats: {
    prepareSeconds: number;
    renderSeconds: number;
    totalSeconds: number;
    /** Segundos de processamento por segundo de vídeo (menor é melhor). */
    renderRatio: number;
    outputBytes: number;
    ffmpeg: BenchStats;
  };
}

function validateRequest(req: PlanRequest): void {
  const count = req.items.length;
  if (count < 1) throw new EngineError("no_photos", "Informe ao menos um item");
  if (count > MAX_ITEMS) {
    throw new EngineError("too_many_photos", `Máximo de ${MAX_ITEMS} itens por vídeo`, {
      photoCount: count,
      maxPhotos: MAX_ITEMS,
    });
  }
  let clips = 0;
  req.items.forEach((item, i) => {
    if (item.type !== "photo" && item.type !== "clip") {
      throw new EngineError("invalid_item", `items[${i}].type deve ser "photo" ou "clip"`, { item: i });
    }
    if (item.type === "clip") {
      clips++;
      if (item.keepAudio !== undefined && typeof item.keepAudio !== "boolean") {
        throw new EngineError("invalid_clip", `items[${i}].keepAudio deve ser true ou false`, { item: i });
      }
      if (item.volume !== undefined && !(typeof item.volume === "number" && item.volume >= 0 && item.volume <= 2)) {
        throw new EngineError("invalid_clip", `items[${i}].volume deve estar entre 0 e 2`, { item: i });
      }
    } else if ([item.start, item.end, item.duration, item.keepAudio, item.volume].some((v) => v !== undefined)) {
      throw new EngineError("invalid_item", `items[${i}]: start, end, duration, keepAudio e volume valem só para clipes`, {
        item: i,
      });
    }
    if (item.focus) {
      const { x, y } = item.focus;
      if (![x, y].every((v) => typeof v === "number" && v >= 0 && v <= 1)) {
        throw new EngineError("invalid_item", `items[${i}].focus: x e y devem estar entre 0 e 1`, { item: i });
      }
    }
    if (item.zoom !== undefined && !(typeof item.zoom === "number" && item.zoom >= 1 && item.zoom <= MAX_ITEM_ZOOM)) {
      throw new EngineError("invalid_item", `items[${i}].zoom: deve estar entre 1 e ${MAX_ITEM_ZOOM}`, { item: i });
    }
    if (item.caption !== undefined && cleanText(item.caption).length > MAX_CAPTION_LENGTH) {
      throw new EngineError("text_too_long", `items[${i}].caption: máximo de ${MAX_CAPTION_LENGTH} caracteres`, {
        item: i,
      });
    }
  });
  if (clips > MAX_CLIPS) {
    throw new EngineError("too_many_clips", `Máximo de ${MAX_CLIPS} clipes por vídeo`, { clipCount: clips, maxClips: MAX_CLIPS });
  }
  if (req.title !== undefined && cleanText(req.title).length > MAX_TITLE_LENGTH) {
    throw new EngineError("text_too_long", `title: máximo de ${MAX_TITLE_LENGTH} caracteres`);
  }
  for (const [slot, text] of Object.entries(req.cardCaptions ?? {})) {
    if (!["intro", "outro", "between"].includes(slot) || typeof text !== "string") {
      throw new EngineError("invalid_item", 'cardCaptions: use "intro", "outro" ou "between", com texto');
    }
    if (cleanText(text).length > MAX_CARD_CAPTION_LENGTH) {
      throw new EngineError("text_too_long", `cardCaptions.${slot}: máximo de ${MAX_CARD_CAPTION_LENGTH} caracteres`);
    }
  }
  const roles = (req.logos ?? []).map((l) => l.role);
  if (roles.length > 2 || new Set(roles).size !== roles.length) {
    throw new EngineError("invalid_logos", "Envie no máximo uma logo por papel (brand e partner)");
  }
}

export type CardSlot = "intro" | "between" | "outro";

/** Passagem "rápida" na batida (s). */
export const BEAT_FAST_PASSAGE = 0.15;

/** Texto de cartão: o mesmo limite do campo no preset. */
export const MAX_CARD_CAPTION_LENGTH = 60;

/** Cartão de logo na linha do tempo, com a logo já escolhida. */
interface PlannedCard {
  kind: "card";
  slot: CardSlot;
  config: CardConfig;
  logoFile: string;
  secondaryFile?: string;
  caption: string;
}

type TimelineEntry = PlannedCard | { kind: "item"; index: number };

/** Passagem entre dois segmentos: tipo fixo (cartões, efeito de logo) ou null (segue o rodízio do preset). */
interface PlannedPassage {
  type: TransitionName | null;
  duration: number;
}

/** Efeito de logo sobre a foto, ancorado no segmento que começa na passagem `passage`. */
interface PlannedEffect {
  kind: "overlay" | "blurred";
  passage: number;
  length: number;
  logoFile: string;
  config: BetweenConfig;
}

interface PlannedTimeline {
  entries: TimelineEntry[];
  passages: PlannedPassage[];
  effects: PlannedEffect[];
  /** Duração mínima (s) de cada segmento além das passagens (efeito "blurred"). */
  minSeconds: number[];
}

/**
 * Monta a linha do tempo: abertura, itens (com cartões ou efeitos de logo a cada N itens)
 * e encerramento, com a transição de cada passagem. Logos pedidas e não enviadas
 * são ignoradas, com aviso.
 */
function planTimeline(req: PlanRequest, logos: Map<LogoRole, string>, warnings: string[]): PlannedTimeline {
  const { preset } = req;
  const t = preset.transition.duration;
  const b = preset.branding;
  const entries: TimelineEntry[] = [];
  const passages: PlannedPassage[] = [];
  const effects: PlannedEffect[] = [];
  const captionOf = (slot: CardSlot, config: { caption?: string }) => {
    const own = req.cardCaptions?.[slot];
    return cleanText(own !== undefined ? own : (config.caption ?? ""));
  };
  const card = (slot: CardSlot, config: CardConfig | null | undefined): PlannedCard | undefined => {
    if (!config) return undefined;
    const logoFile = logos.get(config.role);
    if (!logoFile) {
      warnings.push(`O preset usa a logo "${config.role}" no cartão "${slot}", mas ela não foi enviada; o cartão foi ignorado.`);
      return undefined;
    }
    let secondaryFile: string | undefined;
    if (config.secondary) {
      secondaryFile = logos.get(config.secondary.role);
      if (!secondaryFile) {
        warnings.push(`O preset mostra a logo "${config.secondary.role}" em miniatura no cartão "${slot}", mas ela não foi enviada.`);
      }
    }
    return { kind: "card", slot, config, logoFile, secondaryFile, caption: captionOf(slot, config) };
  };
  /** Passagem que entra no próximo segmento; null = comum. */
  let next: PlannedPassage | null = null;
  const push = (entry: TimelineEntry) => {
    if (entries.length > 0) passages.push(next ?? { type: null, duration: t });
    next = null;
    entries.push(entry);
  };
  const side = (own: CardConfig["transitionIn"]): PlannedPassage => {
    const tr = cardTransitionOf(own, t);
    return { type: tr.type, duration: tr.duration };
  };

  const intro = card("intro", b?.intro);
  if (intro) {
    push(intro);
    next = side(intro.config.transitionOut);
  }

  const between = b?.between ?? null;
  let occurrence = 0;
  let missingWarned = false;
  const count = req.items.length;
  for (let i = 0; i < count; i++) {
    push({ kind: "item", index: i });
    if (!between || i === count - 1 || (i + 1) % between.every !== 0) continue;
    // Logo da vez: a pedida, ou alternando marca e parceiro; se faltar, usa a que veio.
    const wanted: LogoRole = between.role === "alternate" ? (occurrence % 2 === 0 ? "brand" : "partner") : between.role;
    const other: LogoRole = wanted === "brand" ? "partner" : "brand";
    const logoFile = logos.get(wanted) ?? (between.role === "alternate" ? logos.get(other) : undefined);
    occurrence++;
    if (!logoFile) {
      if (!missingWarned) {
        warnings.push(
          between.role === "alternate"
            ? 'O preset usa logos no cartão "between", mas nenhuma logo foi enviada; o cartão foi ignorado.'
            : `O preset usa a logo "${between.role}" no cartão "between", mas ela não foi enviada; o cartão foi ignorado.`,
        );
        missingWarned = true;
      }
      continue;
    }
    if (between.effect === "card") {
      const config: CardConfig = { ...between, role: logos.get(wanted) ? wanted : other, secondary: null };
      next = side(between.transitionIn);
      push({ kind: "card", slot: "between", config, logoFile, caption: captionOf("between", between) });
      next = side(between.transitionOut);
    } else if (between.effect === "overlay") {
      // A passagem entre os dois itens vira a janela do efeito.
      next = { type: "fade", duration: between.duration };
      effects.push({ kind: "overlay", passage: passages.length, length: between.duration, logoFile, config: between });
    } else {
      // Passagem comum; a foto seguinte entra desfocada com a logo por cima.
      effects.push({ kind: "blurred", passage: passages.length, length: between.duration, logoFile, config: between });
    }
  }

  const outro = card("outro", b?.outro);
  if (outro) {
    next = side(outro.config.transitionIn);
    push(outro);
  }

  // Efeito "blurred": a janela começa com a passagem e precisa terminar antes da passagem seguinte.
  const minSeconds = entries.map(() => 0);
  for (const e of effects) {
    if (e.kind !== "blurred") continue;
    const segment = e.passage + 1;
    const after = passages[segment]?.duration ?? 0;
    minSeconds[segment] = Math.max(minSeconds[segment]!, e.length + after);
  }
  return { entries, passages, effects, minSeconds };
}

/**
 * Threads usadas quando a requisição não informa: a variável FFMPEG_THREADS ou, na falta dela,
 * a quantidade de CPUs que o processo pode de fato usar (respeita a cota do container), até 8.
 */
export function defaultThreads(): number {
  const fromEnv = Number(process.env.FFMPEG_THREADS);
  if (Number.isInteger(fromEnv) && fromEnv >= 1 && fromEnv <= 64) return fromEnv;
  return Math.max(1, Math.min(8, availableParallelism()));
}

interface PlannedClip {
  item: number;
  info: ClipInfo;
  start: number;
  length: number;
  fit: "cover" | "contain";
  focus: Focus;
  zoom: number;
  hdr: boolean;
  audio?: { volume: number };
}

/** Resultado da sincronia com a música. */
export interface RhythmInfo {
  /** As fotos trocaram na batida? (falso sem música ou sem batida clara) */
  synced: boolean;
  bpm: number;
  confidence: number;
  every: "auto" | 1 | 2 | 4 | 8;
  /** Batidas ocupadas por cada foto. */
  beatsPerPhoto?: number[];
}

/**
 * Resultado do planejamento: tudo o que se decide sem processar imagem nem vídeo.
 * Os campos internos são usados pelo render; o resumo público está em `duration`,
 * `itemCount` e `warnings`.
 */
export interface RenderPlan {
  duration: number;
  itemCount: number;
  warnings: string[];
  rhythm?: RhythmInfo;
  /** @internal */
  internal: {
    segment?: ReturnType<typeof resolveAudioSegment>;
    clipPlans: Map<number, PlannedClip>;
    logos: Map<LogoRole, string>;
    timeline: PlannedTimeline;
    timing: TimingResult;
    layout: TextLayout;
    safeTop: number;
    safeBottom: number;
    /** Batidas (s, do início do vídeo) e o índice da primeira de um compasso, para o pulso. */
    beats?: { times: number[]; downbeat: number };
  };
}

/**
 * Valida o pedido, sonda áudio e clipes e calcula a linha do tempo, sem renderizar.
 * Leva menos de um segundo; serve para a API recusar um pedido antes de enfileirá-lo.
 */
export async function planRender(req: PlanRequest): Promise<RenderPlan> {
  const { preset, platform } = req;
  const { width: W, height: H, fps } = platform;
  validateRequest(req);
  const count = req.items.length;
  const warnings: string[] = [];

  await assertTransitionsSupported(preset.transition.types);
  for (const f of preset.photo.filters) {
    if (f.type === "lut") {
      await access(join(req.assets.lutsDir, f.file)).catch(() => {
        throw new EngineError("lut_not_found", `LUT não encontrado: ${f.file}`, { file: f.file });
      });
    }
  }

  // 1. Áudio: sonda a faixa e resolve o trecho antes de qualquer trabalho pesado.
  let segment;
  if (req.audio) {
    const info = await probe(req.audio.file);
    if (!info.hasAudio) throw new EngineError("unreadable_media", "O arquivo informado não contém áudio");
    segment = resolveAudioSegment(req.audio, info.duration);
  }

  // 1b. Clipes: sonda cada arquivo, resolve o trecho e decide enquadramento e conversão de cor.
  const filters = await availableFilters();
  const canToneMap = filters.has("zscale") && filters.has("tonemap");
  const clipPlans = new Map<number, PlannedClip>();
  for (const [i, item] of req.items.entries()) {
    if (item.type !== "clip") continue;
    const info = await probeClip(item.file);
    if (Math.max(info.width, info.height) > MAX_CLIP_SIDE) {
      throw new EngineError("clip_too_large", `items[${i}]: resolução máxima de ${MAX_CLIP_SIDE} px no lado maior (4K)`, {
        item: i, width: info.width, height: info.height,
      });
    }
    const range = resolveClipRange(item, info.duration, i);
    const size = displaySize(info);
    const zoom = item.zoom ?? 1;
    const fit = zoom > 1 ? "cover" : resolveFit(preset.photo, coverLoss(size.width, size.height, W, H), item.focus !== undefined);
    let hdr = isHdr(info);
    if (hdr && !canToneMap) {
      warnings.push(`O clipe ${i + 1} é HDR, mas o FFmpeg instalado não converte HDR; as cores podem sair lavadas.`);
      hdr = false;
    }
    let audio: PlannedClip["audio"];
    if (item.keepAudio) {
      if (info.hasAudio) audio = { volume: item.volume ?? 1 };
      else warnings.push(`O clipe ${i + 1} não tem som; o pedido para manter o som original foi ignorado.`);
    }
    clipPlans.set(i, {
      item: i, info, ...range, fit, hdr, audio, zoom,
      focus: fit === "cover" ? (item.focus ?? { x: 0.5, y: 0.5 }) : { x: 0.5, y: 0.5 },
    });
  }
  const photoCount = count - clipPlans.size;

  // 2. Cartões e efeitos de logo, passagens e duração proporcional.
  const logos = new Map((req.logos ?? []).map((l) => [l.role, l.file]));
  const timeline = planTimeline(req, logos, warnings);
  const fixedTypes = timeline.passages.flatMap((p) => (p.type ? [p.type] : []));
  if (fixedTypes.length > 0) await assertTransitionsSupported(fixedTypes);
  const kinds: SegmentKind[] = timeline.entries.map((e) =>
    e.kind === "card" ? "card" : clipPlans.has(e.index) ? "clip" : "photo",
  );
  const cardDurations = timeline.entries.flatMap((e) => (e.kind === "card" ? [e.config.duration] : []));
  const clipLengths = timeline.entries.flatMap((e) => (e.kind === "item" && clipPlans.has(e.index) ? [clipPlans.get(e.index)!.length] : []));
  // 2b. Ritmo: batidas do trecho da música, se o estilo pede sincronia.
  const sync = preset.timing.sync;
  let rhythm: RhythmInfo | undefined;
  let beatGrid: BeatGrid | undefined;
  if (sync) {
    const every = sync.every === "auto" ? "auto" : (Number(sync.every) as 1 | 2 | 4 | 8);
    if (!segment || !req.audio) {
      warnings.push("O estilo sincroniza as fotos com a música, mas o vídeo não tem música: as fotos foram divididas igualmente.");
    } else {
      const length = Math.min(segment.length, platform.maxDuration);
      const analysis = await analyzeBeats(req.audio.file, segment.start, length);
      rhythm = { synced: false, bpm: analysis.bpm, confidence: analysis.confidence, every };
      if (analysis.confidence < BEAT_CONFIDENCE_MIN || analysis.beats.length < 2) {
        warnings.push(
          `A música não tem uma batida clara no trecho escolhido (confiança ${analysis.confidence.toFixed(2)}): ` +
            "as fotos foram divididas igualmente.",
        );
      } else {
        // Com repetição do trecho, as batidas se repetem a cada volta.
        const times: number[] = [];
        for (let lap = 0; lap * segment.length < platform.maxDuration; lap++) {
          for (const t of analysis.beats) {
            const at = lap * segment.length + t;
            if (at < platform.maxDuration && (lap === 0 || segment.loop)) times.push(at);
          }
          if (!segment.loop) break;
        }
        beatGrid = { times, period: analysis.period, downbeat: analysis.downbeat, every };
        rhythm.synced = true;
      }
    }
  }

  // Sincronizado com corte seco ou rápido: as passagens comuns entre itens encurtam
  // (cartões e efeitos de logo mantêm as deles).
  let commonTransition = preset.transition.duration;
  if (beatGrid && sync && sync.cut !== "style") {
    commonTransition = sync.cut === "cut" ? 0 : Math.min(BEAT_FAST_PASSAGE, preset.transition.duration);
    timeline.passages = timeline.passages.map((p) => (p.type === null ? { ...p, duration: commonTransition } : p));
  }

  const timing = computeTiming({
    photoCount,
    fps,
    transition: commonTransition,
    perPhotoMin: preset.timing.perPhotoMin,
    perPhotoMax: preset.timing.perPhotoMax,
    maxDuration: platform.maxDuration,
    mode: req.timing.mode,
    requestedTotal: req.timing.total,
    segment,
    cards: cardDurations,
    clips: clipLengths,
    timeline: { kinds, passages: timeline.passages.map((p) => p.duration), minSeconds: timeline.minSeconds },
    beats: photoCount > 0 ? beatGrid : undefined,
  });
  warnings.push(...timing.warnings);
  if (rhythm && timing.beatsPerPhoto) rhythm.beatsPerPhoto = timing.beatsPerPhoto;

  // Avisos que dependem só do pedido e do preset (repetidos no render, onde os textos são gerados).
  if (req.items.some((item) => item.caption && cleanText(item.caption)) && !preset.text?.caption) {
    warnings.push("Legendas foram enviadas, mas o preset não define estilo de legenda; elas foram ignoradas.");
  }
  if (req.title && cleanText(req.title) && !preset.text?.title) {
    warnings.push("Um título foi enviado, mas o preset não define estilo de título; ele foi ignorado.");
  }
  for (const wm of [preset.branding?.watermark, preset.branding?.watermark2]) {
    if (wm && !logos.get(wm.role)) {
      warnings.push(`O preset usa a logo "${wm.role}" como marca d'água, mas ela não foi enviada.`);
    }
  }

  // Margens para texto e marca d'água: zona segura da plataforma ou barra de cinema, a que for maior.
  const bar = Math.round(preset.letterbox * H);
  const safeTop = Math.max(platform.safeZone.top * H, bar);
  const safeBottom = Math.max(platform.safeZone.bottom * H, bar);
  const layout: TextLayout = {
    frameWidth: W,
    frameHeight: H,
    marginTop: safeTop + 0.02 * H,
    marginBottom: safeBottom + 0.02 * H,
    marginSide: Math.max(platform.safeZone.left, platform.safeZone.right) * W + 0.03 * W,
  };

  return {
    duration: timing.total,
    itemCount: count,
    warnings,
    rhythm,
    internal: {
      segment, clipPlans, logos, timeline, timing, layout, safeTop, safeBottom,
      beats: beatGrid ? { times: beatGrid.times, downbeat: beatGrid.downbeat } : undefined,
    },
  };
}

/**
 * Canto da marca d'água (pixels): zona da "Distância da borda" (ou a barra de cinema, a maior),
 * mais a margem extra (fração da largura, igual nos dois eixos).
 */
export function watermarkPosition(
  platform: PlatformProfile,
  wm: Pick<WatermarkConfig, "position" | "edge" | "margin">,
  size: { width: number; height: number },
  letterboxBar = 0,
): { x: number; y: number } {
  const W = platform.width;
  const H = platform.height;
  const margin = wm.margin * W;
  const [vertical, horizontal] = wm.position.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const zone = zoneForEdge(platform, wm.edge);
  const x =
    horizontal === "left"
      ? zone.left * W + margin
      : horizontal === "right"
        ? W - size.width - zone.right * W - margin
        : (W - size.width) / 2;
  const y =
    vertical === "top"
      ? Math.max(zone.top * H, letterboxBar) + margin
      : H - size.height - Math.max(zone.bottom * H, letterboxBar) - margin;
  return { x, y };
}

export async function renderVideo(req: RenderRequest): Promise<RenderResult> {
  const started = process.hrtime.bigint();
  const { preset, platform } = req;
  const { width: W, height: H, fps } = platform;
  const plan = req.plan ?? (await planRender(req));
  const count = plan.itemCount;
  const warnings = [...plan.warnings];
  const { segment, clipPlans, logos, timeline, timing, layout, safeTop, safeBottom } = plan.internal;
  const cardFrames = [...timing.cardFrames];
  const passageFrames = timing.passageFrames;
  const progress = (fraction: number) => req.onProgress?.(Math.max(0, Math.min(1, fraction)));
  progress(0);

  const supersample = req.encode?.supersample ?? 2;
  const workDir = await mkdtemp(join(tmpdir(), "render-"));
  try {
    const inputs: string[] = [];
    /** Opções de entrada de cada input (clipes: posição e duração do trecho; logos dos efeitos: repetição). */
    const inputOptions = new Map<number, string[]>();
    const segments: Segment[] = [];
    const fits: ("cover" | "contain")[] = [];
    let textCount = 0;
    const writeText = async (lines: string[]): Promise<string> => {
      const file = join(workDir, `texto-${textCount++}.txt`);
      await writeFile(file, lines.join("\n"), "utf8");
      return file;
    };

    const addCard = async (card: PlannedCard): Promise<void> => {
      const file = join(workDir, `cartao-${inputs.length}.jpg`);
      const caption = card.caption;
      const secondary =
        card.secondaryFile && card.config.secondary
          ? { file: card.secondaryFile, widthFraction: card.config.secondary.width }
          : undefined;
      const { captionY } = await prepareCard(
        card.logoFile, file, W, H, card.config.background, card.config.width, caption.length > 0, secondary,
      );
      inputs.push(file);
      segments.push({
        kind: "card",
        frames: cardFrames.shift()!,
        caption: caption
          ? {
              textFile: await writeText(wrapText(caption, charsPerLine({ size: 0.03 }, layout))),
              y: captionY,
              color: card.config.captionColor,
            }
          : undefined,
      });
    };

    // 3. Monta a linha do tempo na ordem planejada: cartões e itens.
    let photoIndex = 0;
    let clipIndex = 0;
    let done = 0;
    for (const entry of timeline.entries) {
      if (entry.kind === "card") {
        await addCard(entry);
        continue;
      }
      const i = entry.index;
      const item = req.items[i]!;
      const caption = item.caption ? cleanText(item.caption) : "";
      let captionFile: string | undefined;
      if (caption) {
        if (preset.text?.caption) {
          captionFile = await writeText(wrapText(caption, charsPerLine(preset.text.caption, layout)));
        }
      }

      const clip = clipPlans.get(i);
      if (clip) {
        fits.push(clip.fit);
        // margem de meio segundo: o filtergraph corta na contagem exata de quadros
        inputOptions.set(inputs.length, [
          "-threads", "2",
          "-ss", clip.start.toFixed(6),
          "-t", Math.min(clip.length + 0.5, clip.info.duration - clip.start + 0.5).toFixed(6),
        ]);
        inputs.push(item.file);
        segments.push({
          kind: "clip",
          frames: timing.clipFrames[clipIndex++]!,
          video: { fit: clip.fit, focus: clip.focus, zoom: clip.zoom, hdr: clip.hdr, info: clip.info },
          captionFile,
          audio: clip.audio,
        });
      } else {
        const file = join(workDir, `foto-${String(i).padStart(3, "0")}.jpg`);
        const prepared = await preparePhoto(
          item.file, file, Math.round(W * supersample), Math.round(H * supersample), preset.photo, item.focus, item.zoom,
        );
        fits.push(prepared.fit);
        const zoom = zoomRange(preset.motion, photoIndex);
        inputs.push(file);
        segments.push({
          kind: "photo",
          frames: timing.photoFrames[photoIndex]!,
          zoomFrom: zoom.from,
          zoomTo: zoom.to,
          pan: panDirection(preset.motion, photoIndex),
          focus: prepared.focus,
          captionFile,
        });
        photoIndex++;
      }
      progress((0.1 * ++done) / count);
    }

    // Transições: cartões e efeitos de logo têm a sua; as demais seguem o rodízio do preset.
    const picked = pickTransitions(preset.transition, timeline.passages.filter((p) => p.type === null).length);
    const transitions = timeline.passages.map((p) => p.type ?? picked.shift()!);
    const starts = segmentStarts(segments, passageFrames, fps);

    // Clarão: flash branco em cada troca comum (na batida) quando sincronizado.
    const flashes: number[] = [];
    if (preset.timing.sync?.flash && plan.internal.beats) {
      timeline.passages.forEach((p, i) => {
        if (p.type === null) flashes.push(starts[i + 1]! + passageFrames[i]! / fps);
      });
    }

    // Pulso na batida: zoom que sobe e volta em cada batida (ou no começo de cada compasso) dentro das fotos.
    const sync = preset.timing.sync;
    if (sync && sync.pulse !== "off" && plan.internal.beats) {
      const { times, downbeat } = plan.internal.beats;
      const chosen = times.filter((_, j) => sync.pulse === "beat" || (j - downbeat) % 4 === 0);
      segments.forEach((seg, i) => {
        if (seg.kind !== "photo") return;
        const from = Math.round(starts[i]! * fps);
        const local = chosen.map((t) => Math.round(t * fps) - from).filter((f) => f >= 0 && f < seg.frames - 2);
        if (local.length > 0) seg.pulse = { frames: local, strength: sync.pulseStrength };
      });
    }

    // 3b. Efeitos de logo sobre a foto: a logo entra como imagem repetida só durante a janela.
    const effects: LogoEffect[] = [];
    const effectLogos = new Map<string, string>();
    for (const e of timeline.effects) {
      const start = starts[e.passage + 1]!;
      const passage = passageFrames[e.passage]! / fps;
      const length = e.kind === "overlay" ? passage : e.length;
      let logo = effectLogos.get(e.logoFile);
      if (!logo) {
        logo = join(workDir, `efeito-logo-${effectLogos.size}.png`);
        await prepareWatermark(e.logoFile, logo, Math.round(e.config.width * W), Math.round(0.5 * H));
        effectLogos.set(e.logoFile, logo);
      }
      inputOptions.set(inputs.length, ["-loop", "1", "-framerate", String(fps), "-t", (length + 2 / fps).toFixed(6)]);
      effects.push({
        kind: e.kind,
        start,
        length,
        passage,
        logoInput: inputs.length,
        opacity: e.config.opacity,
        motion: e.config.motion,
        blur: e.config.blur,
      });
      inputs.push(logo);
    }

    // 4. Título e marcas d'água.
    let title: { textFile: string } | undefined;
    const titleText = req.title ? cleanText(req.title) : "";
    if (titleText) {
      if (preset.text?.title) {
        title = { textFile: await writeText(wrapText(titleText, charsPerLine(preset.text.title, layout))) };
      }
    }

    // A marca d'água aparece só sobre os itens: cada janela vai do meio da passagem de entrada
    // ao meio da passagem de saída de uma sequência de itens, sem os efeitos de logo.
    const itemWindows: { from: number; to: number }[] = [];
    segments.forEach((seg, i) => {
      if (seg.kind === "card") return;
      const inFrames = passageFrames[i - 1] ?? 0;
      const outFrames = passageFrames[i] ?? 0;
      const from = i === 0 ? 0 : starts[i]! + inFrames / 2 / fps;
      const to = i === segments.length - 1 ? timing.total : starts[i]! + (seg.frames - outFrames / 2) / fps;
      const last = itemWindows.at(-1);
      if (last && i > 0 && segments[i - 1]!.kind !== "card") last.to = to;
      else itemWindows.push({ from, to });
    });
    const windows = subtractWindows(
      itemWindows,
      effects.map((e) => ({ from: e.start, to: e.start + e.length })),
    );

    const watermarks: WatermarkLayer[] = [];
    let titleLayout: TextLayout | undefined;
    const marks = [preset.branding?.watermark, preset.branding?.watermark2].filter((w): w is WatermarkConfig => Boolean(w));
    const letterboxBar = Math.round(preset.letterbox * H);
    for (const [j, wm] of marks.entries()) {
      const logoFile = logos.get(wm.role);
      if (!logoFile) continue;
      const file = join(workDir, `marca-${j}.png`);
      const size = await prepareWatermark(logoFile, file, Math.round(wm.width * W), Math.round(0.25 * H));
      const vertical = wm.position.startsWith("top") ? "top" : "bottom";
      const { x, y } = watermarkPosition(platform, wm, size, letterboxBar);
      watermarks.push({ inputIndex: inputs.length, x, y, opacity: wm.opacity, windows });
      inputs.push(file);
      // Título e marca d'água na mesma faixa: o título passa para depois da logo.
      const titleStyle = preset.text?.title;
      if (title && titleStyle && titleStyle.position !== "center") {
        const gap = 0.015 * H;
        const base = titleLayout ?? layout;
        if (titleStyle.position === "top" && vertical === "top") {
          titleLayout = { ...base, marginTop: Math.max(base.marginTop, y + size.height + gap) };
        } else if (titleStyle.position === "bottom" && vertical === "bottom") {
          titleLayout = { ...base, marginBottom: Math.max(base.marginBottom, H - y + gap) };
        }
      }
    }
    const prepared = process.hrtime.bigint();

    // 5. Monta o comando do FFmpeg.
    const graph = buildFiltergraph({
      preset,
      platform,
      segments,
      transitions,
      transitionFrames: timing.transitionFrames,
      passageFrames,
      total: timing.total,
      filterContext: { lutsDir: req.assets.lutsDir },
      fontsDir: req.assets.fontsDir,
      layout,
      title,
      titleLayout,
      watermarks,
      effects,
      flashes,
      audio: segment && !req.audio?.guideOnly
        ? { inputIndex: inputs.length, start: segment.start, segmentLength: segment.length, loop: segment.loop }
        : undefined,
    });

    // -progress escreve "frame=N" na saída padrão; -nostats deixa o log de erros enxuto
    const args: string[] = ["-hide_banner", "-y", "-benchmark", "-nostats", "-progress", "pipe:1"];
    // Em containers, o FFmpeg enxerga os núcleos do host (ex.: 48) e não a cota do container
    // (ex.: 8). Com dezenas de entradas isso cria milhares de threads e o codificador não
    // consegue abrir. Por isso o limite é sempre explícito.
    const threads = req.encode?.threads ?? defaultThreads();
    if (!Number.isInteger(threads) || threads < 1 || threads > 64) {
      throw new EngineError("invalid_threads", "encode.threads deve ser um inteiro entre 1 e 64");
    }
    args.push("-filter_complex_threads", String(threads), "-filter_threads", String(threads));
    // Imagens: uma thread de decodificação basta. Clipes: duas, com a posição do trecho.
    for (const [index, file] of inputs.entries()) {
      args.push(...(inputOptions.get(index) ?? ["-threads", "1"]), "-i", file);
    }
    if (req.audio && !req.audio.guideOnly) args.push("-i", req.audio.file);
    args.push("-filter_complex", graph.graph, "-map", `[${graph.videoLabel}]`);
    if (graph.audioLabel) {
      args.push("-map", `[${graph.audioLabel}]`, "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2");
    }
    args.push(
      "-c:v", "libx264",
      "-preset", req.encode?.x264Preset ?? "medium",
      "-threads", String(threads),
      "-crf", String(req.encode?.crf ?? 20),
      "-profile:v", "high",
      "-pix_fmt", "yuv420p",
      "-r", String(fps),
      "-frames:v", String(timing.totalFrames),
      "-t", timing.total.toFixed(6),
      "-movflags", "+faststart",
      req.output,
    );

    await mkdir(dirname(req.output), { recursive: true });
    let pending = "";
    const res = await runFfmpeg(args, undefined, (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const m = /^frame=(\d+)/.exec(line.trim());
        if (m) progress(0.1 + (0.9 * Number(m[1])) / timing.totalFrames);
      }
    });
    if (res.code !== 0) {
      throw new EngineError("render_failed", "O FFmpeg falhou ao renderizar o vídeo", {
        exitCode: res.code,
        stderr: summarizeFfmpegError(res.stderr),
      });
    }
    const finished = process.hrtime.bigint();
    progress(1);

    const out = await probe(req.output);
    const { size } = await stat(req.output);
    const prepareSeconds = Number(prepared - started) / 1e9;
    const renderSeconds = Number(finished - prepared) / 1e9;
    const looped = Boolean(segment && segment.loop && segment.length < timing.total - 1e-6);

    return {
      output: req.output,
      duration: out.duration,
      width: out.width ?? W,
      height: out.height ?? H,
      fps,
      itemCount: count,
      fits,
      clips: [...clipPlans.values()].map((c) => ({
        item: c.item,
        start: c.start,
        end: round(c.start + c.length),
        hdr: c.hdr,
        keptAudio: c.audio !== undefined,
      })),
      transitions,
      audioSegment: segment
        ? { start: segment.start, end: segment.start + Math.min(segment.length, timing.total), looped }
        : undefined,
      timing,
      rhythm: plan.rhythm,
      warnings,
      stats: {
        prepareSeconds: round(prepareSeconds),
        renderSeconds: round(renderSeconds),
        totalSeconds: round(prepareSeconds + renderSeconds),
        renderRatio: round((prepareSeconds + renderSeconds) / out.duration),
        outputBytes: size,
        ffmpeg: parseBench(res.stderr),
      },
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Janelas de `base` sem os trechos de `cut` (todas em segundos, em ordem). */
export function subtractWindows(
  base: { from: number; to: number }[],
  cut: { from: number; to: number }[],
): { from: number; to: number }[] {
  let out = base.map((w) => ({ ...w }));
  for (const c of cut) {
    out = out.flatMap((w) => {
      if (c.to <= w.from || c.from >= w.to) return [w];
      return [
        ...(c.from > w.from ? [{ from: w.from, to: c.from }] : []),
        ...(c.to < w.to ? [{ from: c.to, to: w.to }] : []),
      ];
    });
  }
  return out.filter((w) => w.to - w.from > 1e-6);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
