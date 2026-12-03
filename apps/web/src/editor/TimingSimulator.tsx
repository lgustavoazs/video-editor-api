import { useState } from "react";
import { durationRange, fitSegment, idealPerPhoto, MAX_VIDEO_SECONDS, suggestedDuration, type Preset } from "./schemaUtil.ts";

const s = (v: number) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")} s`;

/**
 * Simulador do ritmo: mostra, com a mesma regra do motor, quanto um vídeo pode durar
 * com este estilo e o que acontece num trecho de música de certo tamanho.
 */
export function TimingSimulator({ preset }: { preset: Preset }) {
  const [photos, setPhotos] = useState(10);
  const [segment, setSegment] = useState(30);
  const range = durationRange(preset, photos);
  const fit = fitSegment(preset, photos, segment);
  const hasCards = Boolean(preset.branding?.intro || preset.branding?.outro || preset.branding?.between);
  const min = preset.timing?.perPhotoMin ?? 1.5;
  const max = preset.timing?.perPhotoMax ?? 6;

  return (
    <fieldset className="schema-object simulator">
      <legend>Simulador de duração</legend>
      <div className="row wrap">
        <label style={{ width: 120 }}>
          Fotos
          <input type="number" min={1} max={30} value={photos} onChange={(e) => setPhotos(Math.min(30, Math.max(1, Number(e.target.value) | 0)))} />
        </label>
        <label style={{ width: 170 }}>
          Trecho da música (s)
          <input
            type="number"
            min={3}
            max={MAX_VIDEO_SECONDS}
            value={segment}
            onChange={(e) => setSegment(Math.min(MAX_VIDEO_SECONDS, Math.max(3, Number(e.target.value) || 3)))}
          />
        </label>
      </div>
      <ul className="sim-results">
        <li>
          {range.min > MAX_VIDEO_SECONDS ? (
            <>
              Com {photos} fotos, o vídeo teria pelo menos <strong>{s(range.min)}</strong>, acima do máximo das plataformas ({MAX_VIDEO_SECONDS} s): use menos
              fotos ou diminua o mínimo por foto.
            </>
          ) : (
            <>
              Com {photos} {photos === 1 ? "foto" : "fotos"}, o vídeo pode ter de <strong>{s(range.min)}</strong> a{" "}
              <strong>{s(Math.min(range.max, MAX_VIDEO_SECONDS))}</strong>
              {range.max > MAX_VIDEO_SECONDS ? ` (o máximo das plataformas)` : ""}
              {range.cards > 0 ? `, contando ${s(range.cards)} de cartões de logo` : ""}.
            </>
          )}
        </li>
        <li>
          {fit.kind === "ok" && (
            <>
              Num trecho de {s(segment)}, cada foto fica <strong>{s(fit.perPhoto)}</strong> na tela.
            </>
          )}
          {fit.kind === "shortened" && (
            <>
              Num trecho de {s(segment)}, o vídeo fica com <strong>{s(fit.total)}</strong>: cada foto fica no máximo {s(max)}. Para usar o trecho todo,
              adicione fotos ou aumente o máximo por foto.
            </>
          )}
          {fit.kind === "too_many" && (
            <>
              Num trecho de {s(segment)} cabem no máximo <strong>{fit.maxPhotos} fotos</strong> (mínimo de {s(min)} cada); com {photos}, o pedido
              seria recusado.
            </>
          )}
        </li>
        <li>
          Sem música, o site sugere <strong>{s(suggestedDuration(preset, photos))}</strong> para {photos} {photos === 1 ? "foto" : "fotos"} (
          {s(idealPerPhoto(preset))} por foto, o tempo ideal{typeof preset.timing?.perPhotoIdeal === "number" ? "" : ": o meio da faixa"}).
        </li>
      </ul>
      {preset.timing?.sync && (
        <p className="small">
          Sincronia com a música ligada: as fotos trocam nas batidas, então o tempo de cada foto depende do andamento
          (ex.: a 120 BPM uma batida dura 0,5 s; 4 batidas, 2 s). As contas acima valem como referência. Sem música ou sem
          batida clara, vale a divisão igual.
        </p>
      )}
      <p className="muted small">
        Só fotos. Clipes de vídeo têm a duração do trecho escolhido e tiram tempo das fotos.
        {hasCards ? " Os cartões contam quando a logo do papel pedido é enviada." : ""}
      </p>
    </fieldset>
  );
}
