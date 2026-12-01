import { useEffect, useMemo, useRef } from "react";
import { brandingSlots, LIMITS_MB, type CardSlot } from "./lib.ts";

interface Props {
  logos: { brand?: File; partner?: File };
  onChange: (logos: { brand?: File; partner?: File }) => void;
  /** Bloco `branding` do preset escolhido. */
  branding: unknown;
  /** Texto dos cartões trocado neste vídeo. */
  captions: Partial<Record<CardSlot, string>>;
  onCaptions: (captions: Partial<Record<CardSlot, string>>) => void;
}

const CARD_NAMES: Record<CardSlot, string> = {
  intro: "Cartão de abertura",
  between: "Cartão entre itens",
  outro: "Cartão de encerramento",
};

export function LogosPanel({ logos, onChange, branding, captions, onCaptions }: Props) {
  const slots = brandingSlots(branding);
  const b = (branding ?? {}) as Record<string, { caption?: string; effect?: string } | null | undefined>;
  // Cartões com fundo (o efeito sobre a foto não tem texto).
  const cards = (["intro", "between", "outro"] as CardSlot[]).filter((slot) => b[slot] && (slot !== "between" || (b[slot]!.effect ?? "card") === "card"));
  return (
    <section className="card">
      <h2>Logos</h2>
      <p className="muted small hint">
        O estilo escolhido define onde cada logo aparece. Use PNG com fundo transparente para a marca d'água.
      </p>
      <div className="logos">
        <LogoSlot
          label="Marca"
          where={slots.brand}
          file={logos.brand}
          onFile={(f) => onChange({ ...logos, brand: f })}
        />
        <LogoSlot
          label="Parceiro / patrocinador"
          where={slots.partner}
          file={logos.partner}
          onFile={(f) => onChange({ ...logos, partner: f })}
        />
      </div>
      {cards.length > 0 && (
        <div className="card-captions">
          <h3>Textos dos cartões</h3>
          <p className="muted small">Aparecem abaixo da logo. Troque só para este vídeo (ex.: "Apoio", "Patrocínio", "Realização").</p>
          {cards.map((slot) => {
            const own = captions[slot];
            const fromStyle = b[slot]?.caption ?? "";
            return (
              <label key={slot}>
                {CARD_NAMES[slot]}
                <input
                  value={own ?? fromStyle}
                  maxLength={60}
                  placeholder="Sem texto"
                  onChange={(e) => onCaptions({ ...captions, [slot]: e.target.value })}
                />
                {own !== undefined && own !== fromStyle && (
                  <button
                    className="link small"
                    onClick={(e) => {
                      e.preventDefault();
                      const next = { ...captions };
                      delete next[slot];
                      onCaptions(next);
                    }}
                  >
                    Voltar ao texto do estilo{fromStyle ? ` ("${fromStyle}")` : " (sem texto)"}
                  </button>
                )}
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function LogoSlot(props: { label: string; where: string[]; file?: File; onFile: (f?: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const url = useMemo(() => (props.file ? URL.createObjectURL(props.file) : undefined), [props.file]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  const unused = props.where.length === 0;
  return (
    <div className="logo-slot">
      <span className="label">{props.label}</span>
      <div className="logo-preview" onClick={() => input.current?.click()} role="button" tabIndex={0}>
        {url ? <img src={url} alt="" /> : <span className="muted small">Escolher imagem</span>}
      </div>
      <span className={unused && props.file ? "error small" : "muted small"}>
        {unused ? (props.file ? "Este estilo não usa esta logo." : "Não usada por este estilo.") : `Aparece em: ${props.where.join(", ")}.`}
      </span>
      {props.file && (
        <button className="link" onClick={() => props.onFile(undefined)}>
          Remover
        </button>
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (f.size > LIMITS_MB.logo * 1024 * 1024) {
            alert(`A logo passa de ${LIMITS_MB.logo} MB.`);
            return;
          }
          props.onFile(f);
        }}
      />
    </div>
  );
}
