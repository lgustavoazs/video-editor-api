import { createContext, useContext } from "react";
import { changed, defaultsFor, describeValue, fieldKind, isNullable, label, type Json } from "./schemaUtil.ts";

/** Erros de validação por caminho do campo ("/branding/between/duration" → mensagem). */
export const FieldErrors = createContext<Record<string, string>>({});

/** Mensagem de erro de um campo (se houver), no lugar onde o campo aparece. */
export function FieldError({ path }: { path: string }) {
  const message = useContext(FieldErrors)[path];
  return message ? <span className="field-error small">{message}</span> : null;
}

/** Vídeo curto (em loop) de uma transição ou de um efeito, gerado pelo servidor. */
export function DemoVideo({ name, caption }: { name: string; caption?: string }) {
  return (
    <figure className="demo">
      <video key={name} src={`/v1/presets/demos/${encodeURIComponent(name)}`} autoPlay loop muted playsInline width={90} height={160} />
      {caption && <figcaption className="muted small">{caption}</figcaption>}
    </figure>
  );
}

/** Nome da demonstração de um valor de seletor marcado com "x-preview" no schema. */
export function demoName(node: Json, value: string): string | undefined {
  if (node?.["x-preview"] === "transition") return value;
  if (node?.["x-preview"] === "effect") return `efeito-${value}`;
  return undefined;
}

/** O campo vale para o estado atual do bloco? ("x-onlyWhen" no schema: { campo: [valores] }) */
export function applies(child: Json, siblings: Json, parent: Json): boolean {
  const rule = child?.["x-onlyWhen"] as Record<string, string[]> | undefined;
  if (!rule) return true;
  return Object.entries(rule).every(([key, values]) => values.includes(siblings?.[key] ?? parent?.properties?.[key]?.default));
}

/** Botão ↺: volta o campo ao valor de quando o estilo foi aberto. */
export function ResetButton(props: { show: boolean; initial: Json; onReset: () => void; what?: string }) {
  if (!props.show) return null;
  const tip = `Voltar ao valor inicial (${describeValue(props.initial)})`;
  return (
    <button type="button" className="icon reset" title={tip} aria-label={props.what ? `${tip}: ${props.what}` : tip} onClick={props.onReset}>
      ↺
    </button>
  );
}

interface Props {
  node: Json;
  value: Json;
  onChange: (v: Json) => void;
  /** Rótulo quando o nó não tem `title`. */
  name: string;
  /** Caminho JSON do campo (para achar a mensagem de erro). */
  path: string;
  /** Valor de quando o estilo foi aberto. */
  initial?: Json;
  /** Há um valor inicial para comparar? (falso num filtro acrescentado agora). */
  hasInitial?: boolean;
  /** Campos a não desenhar dentro de um objeto (tratados à parte). */
  skip?: string[];
  /** Desenha os filhos de um objeto sem a moldura (o grupo já tem título). */
  flat?: boolean;
}

function step(min: number, max: number, integer: boolean): number {
  if (integer) return 1;
  const span = max - min;
  if (span <= 1) return 0.01;
  if (span <= 10) return 0.05;
  return 1;
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "").replace(".", ","));

/**
 * Um campo do preset desenhado a partir do schema: as faixas, os textos e os valores
 * possíveis vêm de lá, então o editor não deixa sair do que o motor aceita.
 */
export function SchemaField({ node, value, onChange, name, path, initial, hasInitial = false, skip = [], flat = false }: Props) {
  const errors = useContext(FieldErrors);
  const kind = fieldKind(node);
  const title: string = node?.title ?? name;
  const hint: string | undefined = node?.description;
  const current = value === undefined ? node?.default : value;
  const isChanged = hasInitial && changed(value, initial, node?.default);
  const reset = () => onChange(initial === undefined ? undefined : structuredClone(initial));
  const error = errors[path];
  const err = error ? <span className="field-error small">{error}</span> : null;
  const resetButton = <ResetButton show={isChanged} initial={initial === undefined ? node?.default : initial} onReset={reset} what={title} />;

  if (kind === "object") {
    const nullable = isNullable(node);
    const on = current !== null && current !== undefined;
    const children = Object.entries<Json>(node.properties ?? {}).filter(
      ([k, child]) => !skip.includes(k) && child.const === undefined && applies(child, current, node),
    );
    const childHasInitial = hasInitial && initial !== null && initial !== undefined;
    const body = on && (
      <div className={flat ? "fields" : "fields nested"}>
        {children.map(([key, child]) => (
          <SchemaField
            key={key}
            name={key}
            node={child}
            path={`${path}/${key}`}
            value={current?.[key]}
            initial={childHasInitial ? initial[key] : undefined}
            hasInitial={childHasInitial}
            onChange={(v) => {
              const next = { ...(current ?? {}) };
              if (v === undefined) delete next[key];
              else next[key] = v;
              onChange(next);
            }}
          />
        ))}
      </div>
    );
    if (flat && !nullable) return <>{hint && <p className="muted small">{hint}</p>}{err}{body}</>;
    // Num bloco opcional, o ↺ do título só aparece quando ele foi ligado ou desligado.
    const toggled = hasInitial && (initial === null || initial === undefined) !== !on;
    return (
      <fieldset className="schema-object">
        <legend>
          {nullable ? (
            <label className="check inline">
              <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? defaultsFor(node) : null)} />
              {title}
            </label>
          ) : (
            title
          )}
          <ResetButton show={toggled} initial={initial} onReset={reset} what={title} />
        </legend>
        {hint && <p className="muted small">{hint}</p>}
        {err}
        {body}
      </fieldset>
    );
  }

  // Número opcional (null = não definido): caixa para ligar, com o texto do que vale quando desligado.
  if ((kind === "number" || kind === "integer") && isNullable(node)) {
    const on = typeof current === "number";
    const toggle = (
      <label className="checkbox small">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onChange(e.target.checked ? (node["x-onValue"] ?? node.minimum ?? 0) : null)}
        />
        Definir
      </label>
    );
    if (!on) {
      return (
        <div className={error ? "field has-error" : "field"}>
          <span className="field-label">
            {title}
            {resetButton}
          </span>
          {toggle}
          <span className="muted small">{[node["x-offLabel"], hint].filter(Boolean).join(" ")}</span>
          {err}
        </div>
      );
    }
    return (
      <div className="nullable-number">
        {toggle}
        <SchemaField
          node={{ ...node, type: node.type.find((x: string) => x !== "null") }}
          value={value}
          onChange={onChange}
          name={name}
          path={path}
          initial={initial}
          hasInitial={hasInitial}
        />
      </div>
    );
  }

  if (kind === "number" || kind === "integer") {
    const min: number = node.minimum ?? 0;
    const max: number = node.maximum ?? 100;
    const v: number = typeof current === "number" ? current : min;
    const st = step(min, max, kind === "integer");
    return (
      <div className={error ? "field has-error" : "field"}>
        <span className="field-label">
          {title}: <strong>{fmt(v)}</strong>
          {resetButton}
        </span>
        <span className="range-row">
          <input
            type="range"
            min={min}
            max={max}
            step={st}
            value={v}
            aria-label={title}
            title={isChanged ? "Duplo clique volta ao valor inicial" : undefined}
            onChange={(e) => onChange(Number(e.target.value))}
            onDoubleClick={() => isChanged && reset()}
          />
          <input
            className="num"
            type="number"
            min={min}
            max={max}
            step={st}
            value={v}
            aria-label={`${title} (valor)`}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
            }}
          />
        </span>
        {hint && <span className="muted small">{hint}</span>}
        {err}
      </div>
    );
  }

  if (kind === "enum") {
    const demo = demoName(node, current);
    return (
      <div className={`${error ? "field has-error" : "field"}${demo ? " with-demo" : ""}`}>
        <span className="field-label">
          {title}
          {resetButton}
        </span>
        <select value={current ?? ""} aria-label={title} onChange={(e) => onChange(e.target.value)}>
          {(node.enum as string[]).map((opt) => (
            <option key={opt} value={opt}>
              {node["x-labels"]?.[opt] ?? label(opt)}
            </option>
          ))}
        </select>
        {demo && <DemoVideo name={demo} />}
        {hint && <span className="muted small">{hint}</span>}
        {err}
      </div>
    );
  }

  if (kind === "color") {
    return (
      <div className={error ? "field color-field has-error" : "field color-field"}>
        <span className="field-label">
          {title}
          {resetButton}
        </span>
        <input type="color" aria-label={title} value={current ?? "#000000"} onChange={(e) => onChange(e.target.value)} />
        {err}
      </div>
    );
  }

  if (kind === "boolean") {
    return (
      <div className="field">
        <span className="row">
          <label className="check">
            <input type="checkbox" checked={Boolean(current)} onChange={(e) => onChange(e.target.checked)} />
            {title}
          </label>
          {resetButton}
        </span>
        {err}
      </div>
    );
  }

  if (kind === "string") {
    return (
      <div className={error ? "field has-error" : "field"}>
        <span className="field-label">
          {title}
          {resetButton}
        </span>
        <input value={current ?? ""} aria-label={title} maxLength={node.maxLength} onChange={(e) => onChange(e.target.value || undefined)} />
        {hint && <span className="muted small">{hint}</span>}
        {err}
      </div>
    );
  }

  return null;
}
