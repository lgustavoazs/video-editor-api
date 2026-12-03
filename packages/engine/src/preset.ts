import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Ajv, type ErrorObject } from "ajv";
import { EngineError } from "./errors.js";
import { describeErrors, explainErrors, fieldLabel, fmtNumber, type PresetFieldError } from "./presetErrors.js";
import { presetSchema } from "./schema.js";
import type { TransitionConfig, TransitionName } from "./transitions.js";

// ajv-i18n é CommonJS sem tipos por idioma; carregado via require.
const localizePtBr = createRequire(import.meta.url)("ajv-i18n/localize/pt-BR") as (
  errors?: ErrorObject[] | null,
) => void;

export type LogoRole = "brand" | "partner";

export type PhotoFilter =
  | { type: "color"; brightness?: number; contrast?: number; saturation?: number; temperature?: number }
  | { type: "curves"; preset: string }
  | { type: "grayscale"; amount?: number }
  | { type: "sepia"; amount?: number }
  | { type: "lut"; file: string }
  | { type: "vignette"; strength?: number }
  | { type: "grain"; amount?: number }
  | { type: "blur"; radius?: number }
  | { type: "sharpen"; amount?: number }
  | { type: "clarity"; amount?: number };

export interface TextStyle {
  font: "sans" | "sans-bold";
  size: number;
  color: string;
  position: "top" | "center" | "bottom";
  box: boolean;
  boxColor: string;
  boxOpacity: number;
}

export interface TitleStyle extends TextStyle {
  start: number;
  duration: number;
  fade: number;
}

/** Transição própria de um cartão (entrada ou saída). */
export interface CardTransition {
  type: TransitionName;
  duration: number;
}

export interface CardConfig {
  role: LogoRole;
  duration: number;
  background: string;
  width: number;
  caption?: string;
  captionColor: string;
  /** Logo menor abaixo da principal (abertura e encerramento). */
  secondary?: { role: LogoRole; width: number } | null;
  /** Transição ao entrar no cartão (null: fade com a duração do estilo). */
  transitionIn?: CardTransition | null;
  /** Transição ao sair do cartão (null: fade com a duração do estilo). */
  transitionOut?: CardTransition | null;
}

/** Fotos trocando na batida da música (grupo Ritmo). */
export interface BeatSyncConfig {
  every: "auto" | "1" | "2" | "4" | "8";
  /** Passagem entre fotos quando sincronizado: corte seco, rápida ou a do estilo. */
  cut: "cut" | "fast" | "style";
  /** Flash branco em cada troca de foto na batida. */
  flash: boolean;
  pulse: "off" | "bar" | "beat";
  pulseStrength: number;
}

/** Efeito do cartão entre itens. */
export type BetweenEffect = "card" | "overlay" | "blurred";

export interface BetweenConfig extends Omit<CardConfig, "role" | "secondary"> {
  /** "alternate": marca, parceiro, marca… a cada vez. */
  role: LogoRole | "alternate";
  every: number;
  effect: BetweenEffect;
  motion: "rise" | "zoom" | "none";
  opacity: number;
  blur: boolean;
}

export interface WatermarkConfig {
  role: LogoRole;
  position: "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
  width: number;
  opacity: number;
  /** Distância da borda: zona de posts comuns (padrão), de anúncios ou só a margem. */
  edge: "post" | "safe" | "edge";
  margin: number;
}

export interface Preset {
  id: string;
  version: number;
  name: string;
  description?: string;
  photo: {
    fit: "cover" | "contain" | "auto";
    autoThreshold: number;
    background: { type: "blur" | "color"; blur: number; darken: number; color: string };
    filters: PhotoFilter[];
  };
  motion: {
    type: "kenburns" | "none";
    zoomFrom: number;
    zoomTo: number;
    direction: "in" | "out" | "alternate";
    pan: "none" | "left" | "right" | "up" | "down" | "alternate";
  };
  transition: TransitionConfig;
  timing: { perPhotoMin: number; perPhotoMax: number; perPhotoIdeal: number | null; sync: BeatSyncConfig | null };
  audio: { fadeIn: number; fadeOut: number; volume: number; clipDucking: number };
  letterbox: number;
  text: { title: TitleStyle | null; caption: TextStyle | null } | null;
  branding: {
    watermark: WatermarkConfig | null;
    watermark2: WatermarkConfig | null;
    intro: CardConfig | null;
    outro: CardConfig | null;
    between: BetweenConfig | null;
  } | null;
}

const ajv = new Ajv({
  allErrors: true,
  useDefaults: true,
  discriminator: true,
  allowUnionTypes: true,
  // o schema traz "default" dentro de oneOf (dicas para o editor) e títulos; sem modo estrito
  strict: false,
});
const validate = ajv.compile(presetSchema);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Herança: objetos são mesclados campo a campo; listas e valores simples são substituídos. */
export function mergePreset(parent: unknown, child: unknown): unknown {
  if (!isPlainObject(parent) || !isPlainObject(child)) return structuredClone(child);
  const out: Record<string, unknown> = structuredClone(parent);
  for (const [key, value] of Object.entries(child)) {
    out[key] = key in out ? mergePreset(out[key], value) : structuredClone(value);
  }
  return out;
}

/** Tempo mínimo (s) com a logo parada num cartão, entre a transição de entrada e a de saída. */
export const CARD_HOLD = 0.3;

/** Transição efetiva de um lado do cartão: a própria ou fade com a duração das transições do estilo. */
export function cardTransitionOf(own: CardTransition | null | undefined, styleDuration: number): CardTransition {
  return own ?? { type: "fade", duration: styleDuration };
}

/** Erro de preset com a lista de campos (o editor mostra cada mensagem junto do campo). */
function invalid(fields: PresetFieldError[]): EngineError {
  return new EngineError("invalid_preset", describeErrors(fields), {
    errors: fields.map((f) => `${f.field}: ${f.message}`),
    fields,
  });
}

/** Valida contra o JSON Schema, aplica os padrões e normaliza. */
export function parsePreset(raw: unknown): Preset {
  const data = structuredClone(raw) as Record<string, unknown>;
  if (isPlainObject(data)) delete data.extends;

  if (!validate(data)) {
    // useDefaults já preencheu os padrões em "data"; os valores do erro vêm do original.
    const errors = structuredClone(validate.errors ?? []);
    localizePtBr(errors);
    const fields = explainErrors(errors, raw, (e) => e.message ?? "inválido");
    throw invalid(fields.length ? fields : [{ path: "/", field: "Estilo", message: "inválido" }]);
  }

  const p = data as unknown as Preset & {
    transition: Partial<TransitionConfig> & { type?: TransitionName; duration: number };
  };
  const { type, types, ...rest } = p.transition;
  if (type !== undefined && types !== undefined) {
    throw invalid([
      { path: "/transition", field: "Transição", message: 'use "type" (uma transição) ou "types" (uma lista), não os dois' },
    ]);
  }
  p.transition = {
    ...rest,
    types: types ?? [type!],
    order: rest.order ?? "cycle",
    seed: rest.seed ?? 1,
  };

  const problems: PresetFieldError[] = [];
  const add = (path: string, message: string) => problems.push({ path, field: fieldLabel(path, raw), message });
  const s = (v: number) => `${fmtNumber(v)} s`;
  if (p.timing.perPhotoMin > p.timing.perPhotoMax) {
    add(
      "/timing/perPhotoMin",
      `está em ${s(p.timing.perPhotoMin)}, maior que o máximo por foto (${s(p.timing.perPhotoMax)}). ` +
        "O mínimo precisa ser menor ou igual ao máximo.",
    );
  }
  const ideal = p.timing.perPhotoIdeal;
  if (ideal !== null && ideal !== undefined && (ideal < p.timing.perPhotoMin || ideal > p.timing.perPhotoMax)) {
    add(
      "/timing/perPhotoIdeal",
      `está em ${s(ideal)}, fora da faixa por foto (de ${s(p.timing.perPhotoMin)} a ${s(p.timing.perPhotoMax)}). ` +
        "Escolha um tempo dentro da faixa ou ajuste o mínimo e o máximo.",
    );
  }
  const b = p.branding;
  if (b) {
    const t = p.transition.duration;
    const where = (name: string, side: "transitionIn" | "transitionOut", c: CardConfig | BetweenConfig) =>
      c[side] ? `"${fieldLabel(`/branding/${name}/${side}/duration`, raw)}"` : `"${fieldLabel("/transition/duration", raw)}"`;
    const cards = [
      ["intro", b.intro, false, true],
      ["outro", b.outro, true, false],
      ["between", b.between?.effect === "card" ? b.between : null, true, true],
    ] as const;
    for (const [name, c, hasIn, hasOut] of cards) {
      if (!c) continue;
      const inDur = hasIn ? cardTransitionOf(c.transitionIn, t).duration : 0;
      const outDur = hasOut ? cardTransitionOf(c.transitionOut, t).duration : 0;
      const needed = Math.round((inDur + outDur + CARD_HOLD) * 1000) / 1000;
      if (c.duration < needed - 1e-9) {
        const parts = [
          ...(hasIn ? [`entra com uma transição de ${s(inDur)} (${where(name, "transitionIn", c)})`] : []),
          ...(hasOut ? [`sai com uma transição de ${s(outDur)} (${where(name, "transitionOut", c)})`] : []),
        ];
        add(
          `/branding/${name}/duration`,
          `está em ${s(c.duration)}, mas precisa de pelo menos ${s(needed)}. O cartão ${parts.join(" e ")}; ` +
            `além disso, a logo fica parada por ${s(CARD_HOLD)}. ` +
            `Aumente a duração do cartão para ${s(needed)} ou mais, ou diminua a duração das transições.`,
        );
      }
    }
    for (const name of ["intro", "outro"] as const) {
      const c = b[name];
      if (c?.secondary && c.secondary.role === c.role) {
        add(
          `/branding/${name}/secondary/role`,
          "é a mesma logo do cartão. A miniatura serve para mostrar a outra logo: escolha " +
            (c.role === "brand" ? "Parceiro." : "Marca."),
        );
      }
    }
    if (b.watermark && b.watermark2 && b.watermark.role === b.watermark2.role) {
      add(
        "/branding/watermark2/role",
        `é a mesma logo da primeira marca d'água. Use ${b.watermark.role === "brand" ? "Parceiro" : "Marca"} ` +
          "para mostrar as duas logos, cada uma num canto.",
      );
    }
    if (
      b.watermark && b.watermark2 && b.watermark.position === b.watermark2.position
    ) {
      add("/branding/watermark2/position", "é o mesmo canto da primeira marca d'água; as duas logos ficariam uma sobre a outra.");
    }
  }
  if (problems.length) throw invalid(problems);
  return p;
}

export interface LoadPresetOptions {
  /** Pasta onde procurar o preset pai (extends). Padrão: a pasta do próprio arquivo. */
  presetsDir?: string;
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    throw new EngineError("invalid_preset", `Não foi possível ler o preset "${file}": ${(err as Error).message}`);
  }
}

/** Ids dos presets de uma pasta (arquivos .json), em ordem alfabética. */
export async function listPresetFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir);
  return entries
    .filter((f) => f.endsWith(".json") && /^[a-z0-9-]+\.json$/.test(f))
    .map((f) => f.slice(0, -5))
    .sort();
}

export async function loadPreset(file: string, options: LoadPresetOptions = {}): Promise<Preset> {
  const raw = await readJson(file);
  if (!isPlainObject(raw) || typeof raw.extends !== "string") return parsePreset(raw);

  const parentId = raw.extends;
  if (!/^[a-z0-9-]+$/.test(parentId)) {
    throw new EngineError("invalid_preset", `"extends" inválido em "${file}"`);
  }
  const candidates = [join(dirname(file), `${parentId}.json`)];
  if (options.presetsDir) candidates.push(join(options.presetsDir, `${parentId}.json`));

  let parent: unknown;
  for (const candidate of candidates) {
    try {
      parent = JSON.parse(await readFile(candidate, "utf8"));
      break;
    } catch {
      // tenta o próximo
    }
  }
  if (parent === undefined) {
    throw new EngineError("invalid_preset", `Preset pai "${parentId}" não encontrado (extends em "${file}")`);
  }
  if (isPlainObject(parent) && parent.extends !== undefined) {
    throw new EngineError(
      "invalid_preset",
      `Herança em cadeia não é permitida: "${parentId}" também usa extends (em "${file}")`,
    );
  }
  const merged = mergePreset(parent, raw) as Record<string, unknown>;
  // "type" e "types" são alternativos: o que o filho definir substitui o do pai.
  const childTransition = raw.transition;
  if (isPlainObject(childTransition) && isPlainObject(merged.transition)) {
    if ("types" in childTransition && !("type" in childTransition)) delete merged.transition.type;
    if ("type" in childTransition && !("types" in childTransition)) delete merged.transition.types;
  }
  return parsePreset(merged);
}
