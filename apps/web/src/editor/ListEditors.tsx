import { useState } from "react";
import { DemoVideo, FieldError, ResetButton, SchemaField } from "./SchemaField.tsx";
import { canonical, changed, filterSchemas, label, newFilter, SAMPLE_ONLY, type Json } from "./schemaUtil.ts";

/** Lista de filtros: aplicados na ordem em que aparecem. */
export function FiltersEditor(props: { schema: Json; luts: string[]; value: Json[]; initial?: Json[]; onChange: (v: Json[]) => void }) {
  const kinds = filterSchemas(props.schema);
  const [adding, setAdding] = useState(kinds[0]?.properties?.type?.const ?? "color");
  const list = props.value ?? [];
  const initial = props.initial ?? [];
  const listChanged = canonical(list) !== canonical(initial);
  const max: number = props.schema?.properties?.photo?.properties?.filters?.maxItems ?? 12;

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const copy = list.slice();
    [copy[i], copy[j]] = [copy[j], copy[i]];
    props.onChange(copy);
  };

  return (
    <fieldset className="schema-object">
      <legend>
        Filtros (aplicados de cima para baixo)
        <ResetButton show={listChanged} initial={initial.length ? `${initial.length} filtro(s)` : "nenhum filtro"} onReset={() => props.onChange(structuredClone(initial))} what="lista de filtros" />
      </legend>
      {list.length === 0 && <p className="muted small">Nenhum filtro: cores originais.</p>}
      <ol className="filter-list">
        {list.map((f, i) => {
          const node = kinds.find((k) => k.properties?.type?.const === f.type);
          // Os ↺ de cada ajuste comparam com o filtro que estava nesta posição, se for do mesmo tipo.
          const before = initial[i]?.type === f.type ? initial[i] : undefined;
          return (
            <li key={i} className="filter-item">
              <div className="filter-head">
                <strong>{node?.title ?? f.type}</strong>
                {SAMPLE_ONLY.has(f.type) && <span className="tag">só na amostra</span>}
                <span className="grow" />
                <button className="icon" aria-label="Subir filtro" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button className="icon" aria-label="Descer filtro" disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button className="icon" aria-label="Remover filtro" onClick={() => props.onChange(list.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </div>
              {node?.description && <p className="muted small filter-desc">{node.description}</p>}
              <FieldError path={`/photo/filters/${i}`} />
              {f.type === "lut" ? (
                <label className="field">
                  <span className="field-label">
                    Arquivo LUT
                    <ResetButton
                      show={before !== undefined && changed(f.file, before.file)}
                      initial={before?.file}
                      onReset={() => props.onChange(list.map((x, j) => (j === i ? { ...x, file: before!.file } : x)))}
                    />
                  </span>
                  <select value={f.file ?? ""} onChange={(e) => props.onChange(list.map((x, j) => (j === i ? { ...x, file: e.target.value } : x)))}>
                    {props.luts.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <SchemaField
                  name={f.type}
                  node={node && { ...node, description: undefined }}
                  path={`/photo/filters/${i}`}
                  value={f}
                  initial={before}
                  hasInitial={before !== undefined}
                  flat
                  onChange={(v) => props.onChange(list.map((x, j) => (j === i ? { ...v, type: f.type } : x)))}
                />
              )}
            </li>
          );
        })}
      </ol>
      <div className="row">
        <label className="grow">
          Adicionar filtro
          <select value={adding} onChange={(e) => setAdding(e.target.value)}>
            {kinds.map((k) => {
              const t = k.properties?.type?.const as string;
              return (
                <option key={t} value={t} disabled={t === "lut" && props.luts.length === 0}>
                  {k.title}
                  {SAMPLE_ONLY.has(t) ? " (só na amostra)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <button disabled={list.length >= max} onClick={() => props.onChange([...list, newFilter(props.schema, adding, props.luts)])}>
          Adicionar
        </button>
      </div>
    </fieldset>
  );
}

/** Transições: uma lista (uma só = sempre a mesma), em rodízio ou sorteio, e a duração. */
export function TransitionsEditor(props: { node: Json; value: Json; initial: Json; onChange: (v: Json) => void }) {
  const all: string[] = props.node?.properties?.types?.items?.enum ?? [];
  const value = props.value ?? {};
  const types: string[] = value.types ?? (value.type ? [value.type] : ["fade"]);
  const [adding, setAdding] = useState(all.find((t) => !types.includes(t)) ?? "fade");
  /** Transição mostrada no vídeo de demonstração: a escolhida para adicionar ou a clicada na lista. */
  const [showing, setShowing] = useState<string | null>(null);
  const init = props.initial ?? {};
  const initialTypes: string[] = init.types ?? (init.type ? [init.type] : ["fade"]);
  // O editor sempre grava a lista ("types"); uma lista de um item equivale a "type".
  const set = (patch: Json) => {
    const next = { ...value, ...patch };
    delete next.type;
    props.onChange(next);
  };
  return (
    <div className="fields">
      <FieldError path="/transition" />
      <div className="field">
        <span className="field-label">
          Tipos de transição
          <ResetButton show={changed(types, initialTypes)} initial={initialTypes} onReset={() => set({ types: [...initialTypes] })} what="tipos de transição" />
        </span>
        <div className="chips">
          {types.map((t) => (
            <span key={t} className={showing === t ? "chip showing" : "chip"}>
              <button className="chip-name" title="Ver a demonstração" onClick={() => setShowing(t)}>
                {t}
              </button>
              <button aria-label={`Tirar ${t}`} disabled={types.length === 1} onClick={() => set({ types: types.filter((x) => x !== t) })}>
                ✕
              </button>
            </span>
          ))}
        </div>
        <div className="row">
          <select
            className="grow"
            value={adding}
            onChange={(e) => {
              setAdding(e.target.value);
              setShowing(null);
            }}
            aria-label="Transição para adicionar"
          >
            {all.map((t) => (
              <option key={t} value={t} disabled={types.includes(t)}>
                {t}
              </option>
            ))}
          </select>
          <button disabled={types.includes(adding) || types.length >= 20} onClick={() => set({ types: [...types, adding] })}>
            Adicionar
          </button>
        </div>
        <DemoVideo name={showing ?? adding} caption={showing ? `Na lista: ${showing}` : `Para adicionar: ${adding}`} />
        <span className="muted small">
          Clique num nome da lista para ver a demonstração. A prévia rápida mostra todas como dissolver; a amostra real mostra cada uma.
        </span>
      </div>
      {types.length > 1 && (
        <SchemaField name="order" node={props.node.properties.order} path="/transition/order" value={value.order} initial={init.order} hasInitial onChange={(v) => set({ order: v })} />
      )}
      {types.length > 1 && value.order === "random" && (
        <SchemaField name="seed" node={props.node.properties.seed} path="/transition/seed" value={value.seed} initial={init.seed} hasInitial onChange={(v) => set({ seed: v })} />
      )}
      <SchemaField name="duration" node={props.node.properties.duration} path="/transition/duration" value={value.duration} initial={init.duration} hasInitial onChange={(v) => set({ duration: v })} />
      <p className="muted small">
        Os cartões de logo podem ter transições próprias (no grupo Logos); sem elas, usam dissolver ({label("fade")}) com esta duração.
      </p>
    </div>
  );
}
