import type { ErrorObject } from "ajv";
import { presetSchema } from "./schema.js";

/** Um erro de preset ligado a um campo: o editor mostra a mensagem junto do controle. */
export interface PresetFieldError {
  /** Caminho JSON do campo (ex.: "/branding/between/duration"). */
  path: string;
  /** Nome do campo como aparece na tela (ex.: "Logos › Cartão entre itens › Duração (s)"). */
  field: string;
  message: string;
}

// O schema é um objeto literal grande; aqui ele é percorrido como JSON genérico.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = Record<string, any>;

/** Número no formato brasileiro, sem zeros sobrando (1,5; 0,25; 3). */
export function fmtNumber(v: number): string {
  return String(Math.round(v * 1000) / 1000).replace(".", ",");
}

function decode(part: string): string {
  return part.replace(/~1/g, "/").replace(/~0/g, "~");
}

function isArrayNode(node: Node | undefined): boolean {
  const t = node?.type;
  return t === "array" || (Array.isArray(t) && t.includes("array"));
}

/**
 * Segue um caminho JSON pelo schema, usando os valores para escolher o filtro certo
 * dentro da lista. Devolve o nó final e os rótulos de cada nível.
 */
export function resolveField(path: string, data: unknown): { node?: Node; labels: string[]; value: unknown } {
  const parts = path.split("/").slice(1).filter((p) => p !== "").map(decode);
  let node: Node | undefined = presetSchema as Node;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let value: any = data;
  const labels: string[] = [];
  for (const part of parts) {
    if (isArrayNode(node)) {
      const index = Number(part);
      const item = value?.[index];
      let itemNode: Node | undefined = node!.items;
      if (itemNode?.oneOf) {
        itemNode = (itemNode.oneOf as Node[]).find((o) => o.properties?.type?.const === item?.type);
      }
      labels.push(itemNode?.title ? `${index + 1}º: ${itemNode.title}` : `${index + 1}º item`);
      node = itemNode;
      value = item;
    } else {
      const child: Node | undefined = node?.properties?.[part];
      labels.push(child?.title ?? part);
      node = child;
      value = value?.[part];
    }
  }
  return { node, labels, value };
}

/** Nome do campo como aparece na tela. */
export function fieldLabel(path: string, data: unknown): string {
  const { labels } = resolveField(path, data);
  return labels.length ? labels.join(" › ") : "Estilo";
}

const TYPE_NAMES: Record<string, string> = {
  number: "um número",
  integer: "um número inteiro",
  string: "um texto",
  boolean: "verdadeiro ou falso",
  object: "um bloco de campos (objeto)",
  array: "uma lista",
  null: "vazio (null)",
};

function patternHint(pattern: string): string {
  if (pattern.startsWith("^#")) return "use uma cor no formato #rrggbb (ex.: #ff8800)";
  if (pattern.includes("cube")) return "use o nome de um arquivo .cube em minúsculas (ex.: filme-quente.cube)";
  if (pattern === "^[a-z0-9-]+$") return "use só letras minúsculas sem acento, números e hífen (ex.: retro-quente)";
  return "formato inválido";
}

function quoteValue(v: unknown): string {
  return typeof v === "number" ? fmtNumber(v) : JSON.stringify(v);
}

/** Um erro do validador traduzido para quem está editando o estilo. */
function explain(e: ErrorObject, data: unknown, fallback: string): PresetFieldError | null {
  const { node, value } = resolveField(e.instancePath, data);
  let path = e.instancePath || "/";
  let message: string;
  switch (e.keyword) {
    case "required": {
      const missing = e.params.missingProperty as string;
      path = `${e.instancePath}/${missing}`;
      return { path, field: fieldLabel(path, data), message: "precisa ser preenchido" };
    }
    case "additionalProperties": {
      const extra = e.params.additionalProperty as string;
      message = `o campo "${extra}" não existe aqui; confira o nome`;
      break;
    }
    case "minimum":
    case "maximum":
    case "exclusiveMinimum":
    case "exclusiveMaximum": {
      const min = node?.minimum ?? node?.exclusiveMinimum;
      const max = node?.maximum ?? node?.exclusiveMaximum;
      const now = typeof value === "number" ? `; está em ${fmtNumber(value)}` : "";
      if (min !== undefined && max !== undefined) message = `deve ficar entre ${fmtNumber(min)} e ${fmtNumber(max)}${now}`;
      else if (min !== undefined) message = `deve ser no mínimo ${fmtNumber(min)}${now}`;
      else message = `deve ser no máximo ${fmtNumber(max)}${now}`;
      break;
    }
    case "type": {
      const types = ([] as string[]).concat(e.params.type as string | string[]);
      const names = types.flatMap((t) => String(t).split(",")).map((t) => TYPE_NAMES[t] ?? t);
      message = `deve ser ${names.join(" ou ")}`;
      break;
    }
    case "enum": {
      const options = (e.params.allowedValues as unknown[]) ?? [];
      message =
        options.length <= 10
          ? `${quoteValue(value)} não é uma opção válida; use: ${options.map(quoteValue).join(", ")}`
          : `${quoteValue(value)} não é uma opção válida (a lista completa está em /docs)`;
      break;
    }
    case "pattern":
      message = patternHint(e.params.pattern as string);
      break;
    case "minLength":
      message = e.params.limit === 1 ? "não pode ficar vazio" : `deve ter pelo menos ${e.params.limit} caracteres`;
      break;
    case "maxLength":
      message = `deve ter no máximo ${e.params.limit} caracteres`;
      break;
    case "minItems":
      message = `precisa de pelo menos ${e.params.limit} item(ns)`;
      break;
    case "maxItems":
      message = `aceita no máximo ${e.params.limit} itens`;
      break;
    case "discriminator": {
      const tag = (value as Record<string, unknown> | undefined)?.type;
      message = tag === undefined ? 'falta o campo "type" (o tipo do filtro)' : `o tipo de filtro ${quoteValue(tag)} não existe`;
      break;
    }
    case "anyOf":
      if (e.instancePath === "/transition") {
        message = 'informe "type" (uma transição) ou "types" (uma lista de transições)';
        break;
      }
      return null;
    case "oneOf":
    case "if":
      return null;
    default:
      message = fallback;
  }
  return { path, field: fieldLabel(path, data), message };
}

/** Traduz os erros do validador, sem repetições e sem os genéricos que só repetem os específicos. */
export function explainErrors(errors: ErrorObject[], data: unknown, localized: (e: ErrorObject) => string): PresetFieldError[] {
  const transitionChoice = errors.some((e) => e.keyword === "anyOf" && e.instancePath === "/transition");
  const out: PresetFieldError[] = [];
  const seen = new Set<string>();
  for (const e of errors) {
    // a falta de "type" e de "types" vira uma mensagem só (a do anyOf)
    if (transitionChoice && e.keyword === "required" && e.instancePath === "/transition" && ["type", "types"].includes(e.params.missingProperty)) {
      continue;
    }
    const item = explain(e, data, localized(e));
    if (!item) continue;
    const key = `${item.path}\u0000${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Texto de uma lista de erros, uma linha por campo. */
export function describeErrors(errors: PresetFieldError[]): string {
  return `Estilo inválido:\n  - ${errors.map((e) => `${e.field}: ${e.message}`).join("\n  - ")}`;
}
