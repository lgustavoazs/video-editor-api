import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Platform } from "../api.ts";
import { cropLoss } from "../lib.ts";
import { approxLook, previewPhotoSeconds, type Json, type Preset } from "./schemaUtil.ts";

export interface SamplePhoto {
  url: string;
  width: number;
  height: number;
}

interface Props {
  preset: Preset;
  platform: Platform;
  photos: SamplePhoto[];
  logos: { brand?: string; partner?: string };
  /** Mostra as fotos sem os filtros (botão "Ver original", para comparar). */
  original?: boolean;
}

interface Segment {
  kind: "photo" | "card";
  seconds: number;
  /** Duração da passagem que entra neste segmento (s). */
  inDur: number;
  photo?: SamplePhoto;
  photoIndex?: number;
  card?: Json;
  /** Efeito de logo sobre a foto, no começo deste segmento. */
  effect?: { kind: "overlay" | "blurred"; seconds: number; role: "brand" | "partner"; conf: Json };
}

const FRAME_W = 300;

/** Textura de grão (ruído cinza), gerada uma vez. */
function useGrainTexture(): string {
  return useMemo(() => {
    if (typeof document === "undefined") return "";
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    const img = ctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }, []);
}

/** Linha do tempo da prévia: cartões, fotos e efeitos de logo, como o motor monta. */
function buildTimeline(preset: Preset, photos: SamplePhoto[]): Segment[] {
  const b = preset.branding ?? {};
  const per = previewPhotoSeconds(preset.timing);
  const t = Math.min(preset.transition?.duration ?? 0.5, 1.5);
  const own = (tr: Json) => (tr ? Math.min(tr.duration ?? 0.6, 1.5) : t);
  const segs: Segment[] = [];
  let nextIn = t;
  if (b.intro) {
    segs.push({ kind: "card", seconds: b.intro.duration ?? 2, card: b.intro, inDur: 0 });
    nextIn = own(b.intro.transitionOut);
  }
  const between = b.between;
  let occurrence = 0;
  let pendingEffect: Segment["effect"];
  photos.forEach((p, i) => {
    if (i > 0 && between && i % (between.every ?? 3) === 0) {
      const role = between.role === "alternate" ? (occurrence % 2 === 0 ? "brand" : "partner") : (between.role ?? "brand");
      occurrence++;
      const effect = between.effect ?? "card";
      if (effect === "card") {
        segs.push({ kind: "card", seconds: between.duration ?? 2, card: { ...between, role }, inDur: own(between.transitionIn) });
        nextIn = own(between.transitionOut);
      } else {
        pendingEffect = { kind: effect, seconds: between.duration ?? 1.5, role, conf: between };
        if (effect === "overlay") nextIn = Math.min(between.duration ?? 1.5, 2);
      }
    }
    segs.push({ kind: "photo", seconds: per, photo: p, photoIndex: i, inDur: segs.length ? nextIn : 0, effect: pendingEffect });
    pendingEffect = undefined;
    nextIn = t;
  });
  if (b.outro) segs.push({ kind: "card", seconds: b.outro.duration ?? 2, card: b.outro, inDur: own(b.outro.transitionIn) });
  return segs;
}

/**
 * Prévia aproximada, desenhada pelo navegador: serve para ajustar rápido.
 * A referência para aprovar é a amostra real.
 */
export function InstantPreview({ preset, platform, photos, logos, original = false }: Props) {
  const grain = useGrainTexture();
  const [playing, setPlaying] = useState(true);
  const [samples, setSamples] = useState(true);
  const [t, setT] = useState(0);
  const last = useRef<number | null>(null);

  const timeline = useMemo(() => buildTimeline(preset, photos), [preset, photos]);
  const total = timeline.reduce((s, x) => s + x.seconds, 0);
  const H = Math.round((FRAME_W * platform.height) / platform.width);
  const look = approxLook(original ? [] : preset.photo?.filters);

  useEffect(() => {
    if (!playing || total === 0) return;
    let raf = 0;
    const loop = (now: number) => {
      if (last.current !== null) setT((x) => (x + (now - last.current!) / 1000) % total);
      last.current = now;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      last.current = null;
    };
  }, [playing, total]);

  let acc = 0;
  let active = 0;
  let activeStart = 0;
  for (const [i, s] of timeline.entries()) {
    if (t >= acc && t < acc + s.seconds) {
      active = i;
      activeStart = acc;
    }
    acc += s.seconds;
  }
  const activeSeg = timeline[active];
  const passage = activeSeg?.inDur ?? 0.5;
  // Efeito de logo sobre a foto: progresso de 0 a 1 dentro da janela, ou null fora dela.
  const fx = activeSeg?.effect;
  const fxProgress = fx && t - activeStart < fx.seconds ? (t - activeStart) / fx.seconds : null;
  const sz = platform.safeZone;

  if (photos.length === 0) {
    return (
      <div className="preview-frame empty" style={{ width: FRAME_W, height: H }}>
        <span className="muted small">Adicione fotos de exemplo para ver a prévia.</span>
      </div>
    );
  }

  const text = preset.text ?? {};
  const titleOn = samples && text.title && t >= (text.title.start ?? 0) && t < (text.title.start ?? 0) + (text.title.duration ?? 3.5);
  const captionOn = samples && text.caption && activeSeg?.kind === "photo" && (activeSeg.photoIndex ?? 0) % 2 === 1;
  const marks = [preset.branding?.watermark, preset.branding?.watermark2].filter(Boolean) as Json[];
  const onItems = activeSeg?.kind === "photo" && fxProgress === null;
  // Desfoque do efeito: overlay cresce até o meio e some; blurred começa cheio e some na segunda metade.
  const fxBlur =
    fx && fxProgress !== null && fx.conf.blur !== false
      ? (fx.kind === "overlay" ? 1 - Math.abs(2 * fxProgress - 1) : Math.min(1, 2 * (1 - fxProgress))) * 6
      : 0;

  return (
    <div>
      <div className="preview-frame" style={{ width: FRAME_W, height: H }}>
        {timeline.map((seg, i) => (
          <div
            key={i}
            className="layer"
            style={{
              opacity: i === active ? 1 : 0,
              transition: `opacity ${passage}s linear`,
              filter: i === active && fxBlur > 0 ? `blur(${fxBlur.toFixed(2)}px)` : undefined,
            }}
            aria-hidden={i !== active}
          >
            {seg.kind === "photo" ? (
              <PhotoLayer seg={seg} preset={preset} frameW={FRAME_W} frameH={H} active={i === active} filterCss={look.css} />
            ) : (
              <CardLayer card={seg.card} logos={logos} frameW={FRAME_W} frameH={H} />
            )}
          </div>
        ))}
        {/* efeitos sobre a imagem inteira, como no motor */}
        {activeSeg?.kind === "photo" && look.tint && (
          <div className="overlay" style={{ background: look.tint.color, opacity: look.tint.opacity, mixBlendMode: "soft-light" }} />
        )}
        {activeSeg?.kind === "photo" && look.vignette > 0 && (
          <div
            className="overlay"
            style={{ background: `radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,${Math.min(0.95, look.vignette * 1.1)}) 100%)` }}
          />
        )}
        {activeSeg?.kind === "photo" && look.grain > 0 && grain && (
          <div className="overlay grain" style={{ backgroundImage: `url(${grain})`, opacity: Math.min(0.6, look.grain / 60), mixBlendMode: "overlay" }} />
        )}
        {(preset.letterbox ?? 0) > 0 && (
          <>
            <div className="bar top" style={{ height: `${preset.letterbox * 100}%` }} />
            <div className="bar bottom" style={{ height: `${preset.letterbox * 100}%` }} />
          </>
        )}
        {titleOn && <TextBox conf={text.title} text="Título de exemplo" frameH={H} safe={sz} />}
        {captionOn && <TextBox conf={text.caption} text="Legenda de exemplo" frameH={H} safe={sz} />}
        {fx && fxProgress !== null && <EffectLogo fx={fx} progress={fxProgress} logos={logos} />}
        {[...new Set(marks.map((wm) => wm.edge ?? "post"))].map((edge) => {
          const z = zoneForEdge(platform, edge);
          const bar = preset.letterbox ?? 0;
          return (
            <div
              key={edge}
              className="logo-zone"
              title="Área onde as logos podem ficar (Distância da borda)"
              style={{
                top: `${Math.max(z.top, bar) * 100}%`,
                bottom: `${Math.max(z.bottom, bar) * 100}%`,
                left: `${z.left * 100}%`,
                right: `${z.right * 100}%`,
              }}
            />
          );
        })}
        {onItems &&
          marks.map((wm, i) => (
            <Watermark
              key={i}
              conf={wm}
              logo={wm.role === "partner" ? logos.partner : logos.brand}
              frameW={FRAME_W}
              frameH={H}
              zone={zoneForEdge(platform, wm.edge)}
              bar={preset.letterbox ?? 0}
            />
          ))}
      </div>
      {platform.height > platform.width && marks.some((wm) => wm.position === "bottom-right") && (
        <p className="muted small warn-line">
          Logo no canto inferior direito: em Reels, TikTok e Shorts os botões de curtir e compartilhar ficam ali e podem cobrir a logo.
        </p>
      )}
      <div className="row preview-controls">
        <button onClick={() => setPlaying((p) => !p)}>{playing ? "Pausar" : "Tocar"}</button>
        <label className="check inline">
          <input type="checkbox" checked={samples} onChange={(e) => setSamples(e.target.checked)} />
          Textos de exemplo
        </label>
        <span className="muted small">
          {t.toFixed(1).replace(".", ",")} / {total.toFixed(1).replace(".", ",")} s
        </span>
      </div>
      {look.sampleOnly.length > 0 && (
        <p className="muted small">Fora desta prévia (veja na amostra real): {[...new Set(look.sampleOnly)].join(", ")}.</p>
      )}
    </div>
  );
}

function PhotoLayer(props: { seg: Segment; preset: Preset; frameW: number; frameH: number; active: boolean; filterCss: string }) {
  const { seg, preset, frameW, frameH } = props;
  const p = seg.photo!;
  const conf = preset.photo ?? {};
  const loss = cropLoss(p.width, p.height, frameW / frameH);
  const fit = conf.fit === "auto" ? (loss > (conf.autoThreshold ?? 0.5) ? "contain" : "cover") : (conf.fit ?? "cover");
  const motion = preset.motion ?? {};
  const kb = motion.type === "kenburns";
  const idx = seg.photoIndex ?? 0;
  const zoomIn = motion.direction === "in" || (motion.direction !== "out" && idx % 2 === 0);
  const from = zoomIn ? (motion.zoomFrom ?? 1) : (motion.zoomTo ?? 1.12);
  const to = zoomIn ? (motion.zoomTo ?? 1.12) : (motion.zoomFrom ?? 1);
  const panDir = motion.pan === "alternate" ? (["left", "right"] as const)[idx % 2] : motion.pan;
  const shift = Math.max(0, (Math.max(from, to) - 1) / 2) * 100;
  const pan = { left: [shift, -shift, 0, 0], right: [-shift, shift, 0, 0], up: [0, 0, shift, -shift], down: [0, 0, -shift, shift] }[
    panDir as "left" | "right" | "up" | "down"
  ] ?? [0, 0, 0, 0];

  const anim: CSSProperties = kb && props.active
    ? ({
        animation: `kb ${seg.seconds + 1}s linear forwards`,
        "--kb-from": from,
        "--kb-to": to,
        "--kb-x0": `${pan[0]}%`,
        "--kb-x1": `${pan[1]}%`,
        "--kb-y0": `${pan[2]}%`,
        "--kb-y1": `${pan[3]}%`,
      } as CSSProperties)
    : { transform: `scale(${kb ? from : 1})` };

  const bg = conf.background ?? {};
  return (
    <div className="photo-layer" style={{ filter: props.filterCss || undefined }}>
      {fit === "contain" &&
        (bg.type === "color" ? (
          <div className="fill" style={{ background: bg.color ?? "#000" }} />
        ) : (
          <img
            className="fill"
            src={p.url}
            alt=""
            style={{ objectFit: "cover", filter: `blur(${(bg.blur ?? 40) / 8}px) brightness(${1 - (bg.darken ?? 0.35)})`, transform: "scale(1.1)" }}
          />
        ))}
      <div className="kb" style={anim} key={props.active ? "on" : "off"}>
        <img className="fill" src={p.url} alt="" style={{ objectFit: fit === "contain" ? "contain" : "cover" }} />
      </div>
    </div>
  );
}

function LogoImg(props: { role: string; logos: { brand?: string; partner?: string }; width: number; style?: CSSProperties }) {
  const logo = props.role === "partner" ? props.logos.partner : props.logos.brand;
  const style = { width: `${props.width * 100}%`, ...props.style };
  return logo ? (
    <img src={logo} alt="" style={style} />
  ) : (
    <div className="logo-placeholder" style={style}>
      {props.role === "partner" ? "LOGO PARCEIRO" : "LOGO MARCA"}
    </div>
  );
}

function CardLayer(props: { card: Json; logos: { brand?: string; partner?: string }; frameW: number; frameH: number }) {
  const c = props.card ?? {};
  return (
    <div className="card-layer" style={{ background: c.background ?? "#000" }}>
      <LogoImg role={c.role} logos={props.logos} width={c.width ?? 0.5} />
      {c.caption && (
        <span style={{ color: c.captionColor ?? "#fff", fontSize: props.frameH * 0.03 }} className="card-caption">
          {c.caption}
        </span>
      )}
      {c.secondary && <LogoImg role={c.secondary.role} logos={props.logos} width={c.secondary.width ?? 0.18} style={{ marginTop: props.frameH * 0.03 }} />}
    </div>
  );
}

/** Logo do efeito sobre a foto: entra e sai com transparência, subindo ou se aproximando. */
function EffectLogo(props: { fx: NonNullable<Segment["effect"]>; progress: number; logos: { brand?: string; partner?: string } }) {
  const { fx, progress: p } = props;
  const fadeIn = fx.kind === "overlay" ? 0.3 : 0.25;
  const fadeOut = fx.kind === "overlay" ? 0.3 : 0.4;
  const alpha = Math.max(0, Math.min(1, p / fadeIn, (1 - p) / fadeOut)) * (fx.conf.opacity ?? 0.85);
  const motion = fx.conf.motion ?? "rise";
  const transform =
    motion === "rise" ? `translateY(${(4 - 8 * p).toFixed(2)}%)` : motion === "zoom" ? `scale(${(0.9 + 0.2 * p).toFixed(3)})` : undefined;
  return (
    <div className="overlay card-layer effect-logo" style={{ background: "transparent", opacity: alpha, transform }}>
      <LogoImg role={fx.role} logos={props.logos} width={fx.conf.width ?? 0.5} />
    </div>
  );
}

function hexToRgba(hex: string, a: number): string {
  const n = parseInt((hex ?? "#000000").slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function TextBox(props: { conf: Json; text: string; frameH: number; safe: Platform["safeZone"] }) {
  const c = props.conf ?? {};
  const pos: Record<string, CSSProperties> = {
    top: { top: `${props.safe.top * 100}%` },
    center: { top: "50%", transform: "translateY(-50%)" },
    bottom: { bottom: `${props.safe.bottom * 100}%` },
  };
  return (
    <div className="text-row" style={{ ...pos[c.position ?? "bottom"], left: `${props.safe.left * 100}%`, right: `${props.safe.right * 100}%` }}>
      <span
        style={{
          fontSize: (c.size ?? 0.04) * props.frameH,
          color: c.color ?? "#fff",
          fontWeight: c.font === "sans" ? 400 : 700,
          background: c.box === false ? "transparent" : hexToRgba(c.boxColor ?? "#000000", c.boxOpacity ?? 0.5),
          padding: c.box === false ? 0 : "0.15em 0.4em",
        }}
      >
        {props.text}
      </span>
    </div>
  );
}

type Zone = Platform["safeZone"];

/** Margens de uma marca d'água conforme a "Distância da borda" (mesma regra do motor). */
export function zoneForEdge(platform: Platform, edge: string | undefined): Zone {
  if (edge === "safe") return platform.safeZone;
  if (edge === "edge") return { top: 0, bottom: 0, left: 0, right: 0 };
  return platform.logoZone ?? platform.safeZone;
}

function Watermark(props: { conf: Json; logo?: string; frameW: number; frameH: number; zone: Zone; bar: number }) {
  const c = props.conf;
  const [v, h] = (c.position ?? "top-right").split("-") as [string, string];
  const m = c.margin ?? 0.015;
  // Margem em fração da largura (como no motor); na vertical, convertida para a altura.
  const mY = (m * props.frameW) / props.frameH;
  const top = Math.max(props.zone.top, props.bar);
  const bottom = Math.max(props.zone.bottom, props.bar);
  const style: CSSProperties = { width: `${(c.width ?? 0.16) * 100}%`, opacity: c.opacity ?? 0.9 };
  if (v === "top") style.top = `${(top + mY) * 100}%`;
  else style.bottom = `${(bottom + mY) * 100}%`;
  if (h === "left") style.left = `${(props.zone.left + m) * 100}%`;
  else if (h === "right") style.right = `${(props.zone.right + m) * 100}%`;
  else {
    style.left = "50%";
    style.transform = "translateX(-50%)";
  }
  return props.logo ? (
    <img className="watermark" src={props.logo} alt="" style={style} />
  ) : (
    <div className="watermark logo-placeholder small" style={style}>
      {c.role === "partner" ? "PARCEIRO" : "MARCA"}
    </div>
  );
}
