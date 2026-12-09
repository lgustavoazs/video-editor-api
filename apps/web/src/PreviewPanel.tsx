import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Job } from "./api.ts";
import { buildRequest, DEFAULT_PREVIEW_QUALITY, PREVIEW_QUALITIES, requestSignature, type Draft, type PreviewQualityId } from "./lib.ts";
import { shrinkPhoto } from "./media.ts";

type State =
  | { phase: "idle" }
  | { phase: "preparing"; done: number; total: number }
  | { phase: "uploading"; fraction: number; abort: () => void }
  | { phase: "rendering"; id: string; job?: Job; signature: string }
  | { phase: "done"; id: string; job: Job; signature: string }
  | { phase: "error"; message: string };

const fmt = (v: number, digits = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: digits });

/**
 * Pré-visualização do vídeo antes de gerar o final: mesmo pedido, em miniatura (menos pixels e
 * menos quadros), pela rota /v1/previews. As fotos JPEG são reduzidas no navegador antes do envio.
 */
export function PreviewPanel({ draft, validate }: { draft: Draft; validate: () => string[] }) {
  const [quality, setQuality] = useState<PreviewQualityId>(DEFAULT_PREVIEW_QUALITY);
  const [state, setState] = useState<State>({ phase: "idle" });
  const [problems, setProblems] = useState<string[]>([]);
  const alive = useRef(true);
  const run = useRef(0); // identifica a pré-visualização em andamento (a mais nova vale)

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current++;
    };
  }, []);

  const signature = useMemo(() => {
    const { options, files } = buildRequest(draft);
    return requestSignature({ ...options, previewQuality: quality }, files);
  }, [draft, quality]);

  async function generate() {
    const found = validate();
    setProblems(found);
    if (found.length) return;
    const mine = ++run.current;
    const current = () => alive.current && run.current === mine;
    const { options, files } = buildRequest(draft);
    const signed = requestSignature({ ...options, previewQuality: quality }, files);
    try {
      const prepared: [string, File][] = [];
      for (const [i, [field, file]] of files.entries()) {
        if (!current()) return;
        setState({ phase: "preparing", done: i, total: files.length });
        prepared.push([field, await shrinkPhoto(file)]);
      }
      if (!current()) return;
      const form = new FormData();
      form.append("options", JSON.stringify({ ...options, previewQuality: quality }));
      for (const [field, file] of prepared) form.append(field, file, file.name);
      const req = api.createVideo(form, (fraction) => current() && setState({ phase: "uploading", fraction, abort: req.abort }), "/v1/previews");
      setState({ phase: "uploading", fraction: 0, abort: req.abort });
      const created = await req.promise;
      if (!current()) return;
      setState({ phase: "rendering", id: created.id, signature: signed });
      for (;;) {
        const job = await api.preview(created.id);
        if (!current()) return;
        if (job.status === "done") return setState({ phase: "done", id: created.id, job, signature: signed });
        if (job.status !== "queued" && job.status !== "processing") {
          return setState({ phase: "error", message: job.error?.message ?? "A pré-visualização não foi gerada." });
        }
        setState({ phase: "rendering", id: created.id, job, signature: signed });
        await new Promise((r) => setTimeout(r, 1000));
      }
    } catch (err) {
      if (!current()) return;
      if (err instanceof ApiError && err.code === "aborted") setState({ phase: "idle" });
      else setState({ phase: "error", message: err instanceof ApiError ? err.message : "Falha ao gerar a pré-visualização." });
    }
  }

  const busy = state.phase === "preparing" || state.phase === "uploading" || state.phase === "rendering";
  const shown = state.phase === "done" ? state : null;
  const stale = shown !== null && shown.signature !== signature;
  const result = shown?.job.result;
  const took = shown?.job.startedAt && shown.job.finishedAt ? (Date.parse(shown.job.finishedAt) - Date.parse(shown.job.startedAt)) / 1000 : null;

  return (
    <section className="card preview-panel">
      <h2>Pré-visualização</h2>
      <p className="muted small">
        Uma versão pequena e leve do vídeo, para conferir ordem, tempos, transições, cartões, logos e ritmo antes de gerar o final. Não mostra grão nem
        nitidez.
      </p>
      <div className="row wrap">
        <label className="grow">
          Tamanho (teste: depois ficará só um)
          <select value={quality} onChange={(e) => setQuality(e.target.value as PreviewQualityId)} disabled={busy}>
            {PREVIEW_QUALITIES.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => void generate()} disabled={busy || draft.items.length === 0}>
          {shown ? "Gerar a pré-visualização de novo" : "Gerar pré-visualização"}
        </button>
      </div>

      {problems.length > 0 && (
        <ul className="errors">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {state.phase === "preparing" && <p className="muted">Preparando as fotos… {state.done + 1} de {state.total}</p>}
      {state.phase === "uploading" && (
        <>
          <p>Enviando… {Math.round(state.fraction * 100)}%</p>
          <div className="progress">
            <div style={{ width: `${Math.max(2, state.fraction * 100)}%` }} />
          </div>
          <div className="actions">
            <button onClick={state.abort}>Cancelar envio</button>
          </div>
        </>
      )}
      {state.phase === "rendering" && (
        <>
          <p>
            {state.job?.status === "queued" && state.job.queuePosition ? `Na fila (posição ${state.job.queuePosition})…` : `Gerando… ${Math.round(state.job?.progress ?? 0)}%`}
          </p>
          <div className="progress">
            <div style={{ width: `${Math.max(2, state.job?.progress ?? 0)}%` }} />
          </div>
        </>
      )}
      {state.phase === "error" && <p className="error">{state.message}</p>}

      {shown && (
        <div className="preview-result">
          {stale && (
            <p className="warn-line small">Você mudou algo depois desta pré-visualização. Gere de novo para ver as mudanças.</p>
          )}
          <video key={shown.id} controls playsInline src={api.previewDownloadUrl(shown.id)} className={stale ? "stale" : undefined} />
          <p className="muted small">
            {result ? `${result.width}×${result.height}` : ""}
            {result?.fps ? ` a ${result.fps} quadros/s` : ""}
            {result ? ` · ${fmt(result.duration)} s de vídeo` : ""}
            {took !== null ? ` · gerada em ${fmt(took)} s` : ""}
            {shown.job.sizeBytes ? ` · ${fmt(shown.job.sizeBytes / 1e6)} MB` : ""}
          </p>
          {shown.job.warnings.length > 0 && (
            <ul className="muted small">
              {shown.job.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
