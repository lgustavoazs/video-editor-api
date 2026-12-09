import { clipVideoParts, type ClipVideoInput } from "./clip.js";
import { n, photoFilterToFfmpeg, quote, type FilterContext } from "./filters.js";
import type { PlatformProfile } from "./platforms.js";
import type { Focus } from "./prepare.js";
import type { Preset, TextStyle } from "./preset.js";
import { drawText, type TextLayout } from "./text.js";

export type PanDirection = "none" | "left" | "right" | "up" | "down";

export interface PhotoSegment {
  kind: "photo";
  frames: number;
  zoomFrom: number;
  zoomTo: number;
  pan: PanDirection;
  focus: Focus;
  /** Arquivo com a legenda já quebrada em linhas. */
  captionFile?: string;
  /** Pulso na batida: quadros (dentro da foto) em que o zoom sobe, e quanto. */
  pulse?: { frames: number[]; strength: number };
}

export interface CardSegment {
  kind: "card";
  frames: number;
  caption?: { textFile: string; y: number; color: string };
}

export interface ClipSegment {
  kind: "clip";
  frames: number;
  video: Omit<ClipVideoInput, "index" | "frames">;
  /** Arquivo com a legenda já quebrada em linhas. */
  captionFile?: string;
  /** Presente quando o som original do clipe entra na mixagem. */
  audio?: { volume: number };
}

/** Um trecho da linha do tempo. O índice na lista é o índice do input no FFmpeg. */
export type Segment = PhotoSegment | CardSegment | ClipSegment;

/** Zoom inicial e final de uma foto, considerando a direção do preset. */
export function zoomRange(motion: Preset["motion"], photoIndex: number): { from: number; to: number } {
  if (motion.type === "none") return { from: 1, to: 1 };
  const lo = Math.min(motion.zoomFrom, motion.zoomTo);
  const hi = Math.max(motion.zoomFrom, motion.zoomTo);
  const zoomIn = motion.direction === "in" || (motion.direction === "alternate" && photoIndex % 2 === 0);
  return zoomIn ? { from: lo, to: hi } : { from: hi, to: lo };
}

/** Deslocamento de uma foto, considerando o modo do preset. */
export function panDirection(motion: Preset["motion"], photoIndex: number): PanDirection {
  if (motion.type === "none" || motion.pan === "none") return "none";
  if (motion.pan === "alternate") return photoIndex % 2 === 0 ? "right" : "left";
  return motion.pan;
}

/**
 * Soma dos pulsos: em cada batida o valor sobe de 0 a 1 em 2 quadros e volta suave
 * (meia-vida de ~0,12 s). Só uma batida pesa por vez na prática.
 */
function pulseTerms(frames: number[], fps: number): string {
  const decay = n(Math.max(1, 0.17 * fps), 3);
  return frames
    .map((f) => `if(lt(on,${f}),0,if(lt(on,${f + 2}),(on-${f})/2,exp(-(on-${f + 2})/${decay})))`)
    .join("+");
}

function zoompan(segment: PhotoSegment | CardSegment, width: number, height: number, fps: number): string {
  const frames = segment.frames;
  if (segment.kind === "card") {
    return `zoompan=z=1:x=0:y=0:d=${frames}:s=${width}x${height}:fps=${fps}`;
  }
  const { zoomFrom: from, zoomTo: to, pan, focus } = segment;
  const progress = frames > 1 ? `min(on/${frames - 1},1)` : "0";
  let zoom = from === to ? n(from) : `${n(from)}+(${n(to - from)})*${progress}`;
  if (segment.pulse && segment.pulse.frames.length > 0) {
    zoom = `(${zoom})*(1+${n(segment.pulse.strength, 4)}*(${pulseTerms(segment.pulse.frames, fps)}))`;
  }
  // sem deslocamento, a janela fica centrada no ponto de interesse, sem sair da imagem
  let x = `max(0,min(iw-iw/zoom,${n(focus.x)}*iw-iw/zoom/2))`;
  let y = `max(0,min(ih-ih/zoom,${n(focus.y)}*ih-ih/zoom/2))`;
  // com deslocamento, a janela percorre toda a folga que o zoom deixa naquele eixo
  if (pan === "right") x = `(iw-iw/zoom)*${progress}`;
  if (pan === "left") x = `(iw-iw/zoom)*(1-${progress})`;
  if (pan === "down") y = `(ih-ih/zoom)*${progress}`;
  if (pan === "up") y = `(ih-ih/zoom)*(1-${progress})`;
  return `zoompan=z='${zoom}':x='${x}':y='${y}':d=${frames}:s=${width}x${height}:fps=${fps}`;
}

/** Marca d'água: logo fixa num canto, só sobre os itens. */
export interface WatermarkLayer {
  inputIndex: number;
  x: number;
  y: number;
  opacity: number;
  /** Janelas (em segundos) em que a marca d'água aparece: ela fica fora dos cartões e dos efeitos de logo. */
  windows: { from: number; to: number }[];
}

/**
 * Efeito de logo sobre a foto (cartão entre itens com efeito "overlay" ou "blurred"):
 * uma janela de tempo em que a imagem desfoca e volta nítida, com a logo por cima.
 */
export interface LogoEffect {
  kind: "overlay" | "blurred";
  /** Início e duração da janela (s). */
  start: number;
  length: number;
  /** Duração da passagem que abre a janela (s): no efeito "blurred", a logo e o desfoque entram junto com ela. */
  passage: number;
  /** Input da logo (imagem repetida durante a janela, já no tamanho final). */
  logoInput: number;
  opacity: number;
  motion: "rise" | "zoom" | "none";
  blur: boolean;
}

export interface FiltergraphInput {
  preset: Preset;
  platform: PlatformProfile;
  segments: Segment[];
  /** Transição de cada passagem entre segmentos (segments.length - 1 itens). */
  transitions: string[];
  /** Quadros da transição comum do preset (rampas de áudio). */
  transitionFrames: number;
  /** Quadros de cada passagem (padrão: todas com `transitionFrames`). */
  passageFrames?: number[];
  /** Duração final do vídeo, em segundos. */
  total: number;
  filterContext: FilterContext;
  fontsDir: string;
  layout: TextLayout;
  title?: { textFile: string };
  watermarks?: WatermarkLayer[];
  effects?: LogoEffect[];
  /** Instantes (s) de um flash branco curto (troca de foto na batida). */
  flashes?: number[];
  /** Margens do título, quando diferem das do restante do texto (ex.: para não cobrir a marca d'água). */
  titleLayout?: TextLayout;
  audio?: {
    inputIndex: number;
    start: number;
    /** Duração do trecho escolhido. */
    segmentLength: number;
    loop: boolean;
  };
}

export interface Filtergraph {
  graph: string;
  videoLabel: string;
  audioLabel?: string;
}

const CARD_CAPTION_STYLE: Omit<TextStyle, "color"> = {
  font: "sans-bold",
  size: 0.03,
  position: "center",
  box: false,
  boxColor: "#000000",
  boxOpacity: 0,
};

/** Início (s) de cada segmento: o anterior termina, menos a sobreposição da passagem. */
export function segmentStarts(segments: { frames: number }[], passageFrames: number[], fps: number): number[] {
  const starts: number[] = [];
  let startFrame = 0;
  segments.forEach((segment, i) => {
    starts.push(startFrame / fps);
    startFrame += segment.frames - (passageFrames[i] ?? 0);
  });
  return starts;
}

/**
 * Monta o filter_complex: um ramo por segmento (Ken Burns + filtros nas fotos),
 * transições encadeadas com xfade, acabamento (barras, título, marca d'água)
 * e o ramo de áudio (corte do trecho, loop, fades).
 */
/** Quadros por segundo de referência do clarão (cada nível dura 1/30 s). */
const FLASH_FPS = 30;

export function buildFiltergraph(input: FiltergraphInput): Filtergraph {
  const { preset, platform, segments, layout } = input;
  const { width, height, fps } = platform;
  const parts: string[] = [];
  const photoFilters = preset.photo.filters.flatMap((f) => photoFilterToFfmpeg(f, input.filterContext));

  segments.forEach((segment, i) => {
    if (segment.kind === "clip") {
      const clip = clipVideoParts({ index: i, frames: segment.frames, ...segment.video }, preset.photo, width, height, fps);
      parts.push(...clip.parts);
      const chain = [...photoFilters];
      if (segment.captionFile && preset.text?.caption) {
        chain.push(
          drawText({ style: preset.text.caption, layout, textFile: segment.captionFile, fontsDir: input.fontsDir }),
        );
      }
      // repete o último quadro se o arquivo tiver um quadro a menos e corta na contagem exata.
      // O fps final declara a taxa de quadros no ramo: o FFmpeg 7 perde essa informação
      // no overlay do fundo desfocado, e o xfade recusa entradas sem ela.
      chain.push(
        "format=yuv420p",
        "setsar=1",
        "tpad=stop_mode=clone:stop_duration=1",
        `trim=end_frame=${segment.frames}`,
        "setpts=PTS-STARTPTS",
        `fps=${fps}`,
      );
      parts.push(`[${clip.label}]${chain.join(",")}[v${i}]`);
      return;
    }
    const chain = [zoompan(segment, width, height, fps)];
    if (segment.kind === "photo") {
      chain.push(...photoFilters);
      if (segment.captionFile && preset.text?.caption) {
        chain.push(
          drawText({ style: preset.text.caption, layout, textFile: segment.captionFile, fontsDir: input.fontsDir }),
        );
      }
    } else if (segment.caption) {
      chain.push(
        drawText({
          style: { ...CARD_CAPTION_STYLE, color: segment.caption.color },
          layout,
          textFile: segment.caption.textFile,
          fontsDir: input.fontsDir,
          fixedY: segment.caption.y,
        }),
      );
    }
    chain.push("format=yuv420p", "setsar=1");
    parts.push(`[${i}:v]${chain.join(",")}[v${i}]`);
  });

  const passageFrames = input.passageFrames ?? segments.slice(1).map(() => input.transitionFrames);
  let videoLabel = "v0";
  if (segments.length > 1) {
    if (passageFrames.every((f) => f === 0)) {
      const inputs = segments.map((_, i) => `[v${i}]`).join("");
      parts.push(`${inputs}concat=n=${segments.length}:v=1:a=0[vcat]`);
      videoLabel = "vcat";
    } else {
      // cada passagem começa onde o trecho anterior termina, menos a sobreposição
      let offsetFrames = 0;
      for (let i = 1; i < segments.length; i++) {
        const frames = passageFrames[i - 1]!;
        offsetFrames += segments[i - 1]!.frames - frames;
        const out = `x${i}`;
        parts.push(
          frames === 0
            ? `[${videoLabel}][v${i}]concat=n=2:v=1:a=0[${out}]`
            : `[${videoLabel}][v${i}]xfade=transition=${input.transitions[i - 1]}:duration=${n(frames / fps, 6)}:offset=${n(offsetFrames / fps, 6)}[${out}]`,
        );
        videoLabel = out;
      }
    }
  }

  // Efeitos de logo sobre a foto: desfoque que entra e sai e a logo por cima, em janelas de tempo.
  const effects = input.effects ?? [];
  if (effects.length > 0) {
    const blurred = effects.filter((e) => e.blur);
    if (blurred.length > 0) {
      const copies = blurred.map((_, j) => `[fxs${j}]`).join("");
      parts.push(`[${videoLabel}]split=${blurred.length + 1}[fxbase]${copies}`);
      let base = "fxbase";
      const sigma = n(Math.max(4, width / 40), 2);
      blurred.forEach((e, j) => {
        const end = e.start + e.length;
        // overlay: o desfoque cresce até o meio da passagem e some até o fim;
        // blurred: entra junto com a passagem e some na segunda metade da janela.
        const fadeIn = e.kind === "overlay" ? e.length / 2 : Math.min(e.passage, e.length / 3);
        const fadeOut = e.length / 2;
        parts.push(
          `[fxs${j}]trim=start=${n(e.start, 6)}:end=${n(end, 6)},gblur=sigma=${sigma},format=yuva420p,` +
            `fade=t=in:st=${n(e.start, 6)}:d=${n(Math.max(fadeIn, 1 / fps), 6)}:alpha=1,` +
            `fade=t=out:st=${n(end - fadeOut, 6)}:d=${n(fadeOut, 6)}:alpha=1[fxb${j}]`,
        );
        const out = `fxo${j}`;
        parts.push(`[${base}][fxb${j}]overlay=eof_action=pass:format=auto[${out}]`);
        base = out;
      });
      videoLabel = base;
    }
    effects.forEach((e, j) => {
      const end = e.start + e.length;
      const progress = `clip((t-${n(e.start, 4)})/${n(e.length, 4)},0,1)`;
      const fadeIn = e.kind === "overlay" ? 0.3 * e.length : Math.min(e.passage, e.length / 3);
      const fadeOut = e.kind === "overlay" ? 0.3 * e.length : 0.4 * e.length;
      const chain = [
        `setpts=PTS+${n(e.start, 6)}/TB`,
        "format=rgba",
        ...(e.opacity < 1 ? [`colorchannelmixer=aa=${n(e.opacity, 3)}`] : []),
        // aproximar: a logo cresce 20% ao longo da janela
        ...(e.motion === "zoom" ? [`scale=w=${quote(`trunc(iw*(0.9+0.2*${progress})/2)*2`)}:h=-2:eval=frame`] : []),
        `fade=t=in:st=${n(e.start, 6)}:d=${n(Math.max(fadeIn, 1 / fps), 6)}:alpha=1`,
        `fade=t=out:st=${n(end - fadeOut, 6)}:d=${n(fadeOut, 6)}:alpha=1`,
      ];
      parts.push(`[${e.logoInput}:v]${chain.join(",")}[fxl${j}]`);
      // subir: a logo sobe 4% da altura do quadro ao longo da janela
      const y = e.motion === "rise" ? `(H-h)/2+${n(0.04 * height, 1)}-${n(0.08 * height, 1)}*${progress}` : "(H-h)/2";
      const out = `fxv${j}`;
      parts.push(
        `[${videoLabel}][fxl${j}]overlay=x=(W-w)/2:y=${quote(y)}:enable=${quote(`between(t,${n(e.start, 4)},${n(end, 4)})`)}:eof_action=pass:format=auto[${out}]`,
      );
      videoLabel = out;
    });
    parts.push(`[${videoLabel}]format=yuv420p[fxout]`);
    videoLabel = "fxout";
  }

  // Acabamento sobre o vídeo já montado.
  const finish: string[] = [];
  if (preset.letterbox > 0) {
    const bar = Math.round(preset.letterbox * height);
    finish.push(
      `drawbox=x=0:y=0:w=iw:h=${bar}:color=black:t=fill`,
      `drawbox=x=0:y=ih-${bar}:w=iw:h=${bar}:color=black:t=fill`,
    );
  }
  if (input.title && preset.text?.title) {
    const style = preset.text.title;
    const end = Math.min(input.total, style.start + style.duration);
    finish.push(
      drawText({
        style,
        layout: input.titleLayout ?? layout,
        textFile: input.title.textFile,
        fontsDir: input.fontsDir,
        window: { start: style.start, end, fade: Math.min(style.fade, (end - style.start) / 2) },
      }),
    );
  }
  if (finish.length > 0) {
    parts.push(`[${videoLabel}]${finish.join(",")}[vfin]`);
    videoLabel = "vfin";
  }
  // Clarão: três níveis brancos que somem (75%, 45%, 20%), em todas as trocas de uma vez. Cada
  // nível dura 1/30 s qualquer que seja o fps (a 15 quadros/s, a pré-visualização mostra o
  // primeiro e o terceiro: o clarão dura o mesmo, em segundos).
  const flashes = input.flashes ?? [];
  if (flashes.length > 0) {
    const levels = [0.75, 0.45, 0.2];
    const step = 1 / FLASH_FPS;
    const boxes = levels.map((alpha, k) => {
      const enable = flashes
        .map((t) => `between(t,${n(t + (k - 0.5) * step, 4)},${n(t + (k + 0.5) * step, 4)})`)
        .join("+");
      return `drawbox=x=0:y=0:w=iw:h=ih:color=white@${alpha}:t=fill:enable=${quote(enable)}`;
    });
    parts.push(`[${videoLabel}]${boxes.join(",")}[vflash]`);
    videoLabel = "vflash";
  }

  (input.watermarks ?? []).forEach((w, j) => {
    if (w.windows.length === 0) return;
    const logo = `format=rgba${w.opacity < 1 ? `,colorchannelmixer=aa=${n(w.opacity, 3)}` : ""}`;
    parts.push(`[${w.inputIndex}:v]${logo}[wm${j}]`);
    const out = `vwm${j}`;
    parts.push(
      `[${videoLabel}][wm${j}]overlay=x=${Math.round(w.x)}:y=${Math.round(w.y)}:enable=${quote(w.windows.map((x) => `between(t,${n(x.from)},${n(x.to)})`).join("+"))}:format=auto,format=yuv420p[${out}]`,
    );
    videoLabel = out;
  });

  // Início de cada segmento na linha do tempo (s): o anterior termina, menos a sobreposição.
  const starts = segmentStarts(segments, passageFrames, fps);
  const transitionSeconds = input.transitionFrames / fps;
  const clipAudio = segments.flatMap((s, i) =>
    s.kind === "clip" && s.audio
      ? [{
          index: i, volume: s.audio.volume, start: starts[i]!, length: s.frames / fps,
          fadeIn: (passageFrames[i - 1] ?? 0) / fps, fadeOut: (passageFrames[i] ?? 0) / fps,
        }]
      : [],
  );

  let audioLabel: string | undefined;
  const total = input.total;
  if (input.audio) {
    const { inputIndex, start, segmentLength, loop } = input.audio;
    const used = Math.min(segmentLength, total);
    const needsLoop = loop && segmentLength < total - 1e-6;
    const audible = needsLoop ? total : used;

    // Os fades nunca ocupam mais que o áudio inteiro.
    const fadeTotal = preset.audio.fadeIn + preset.audio.fadeOut;
    const scale = fadeTotal > audible ? audible / fadeTotal : 1;
    const fadeIn = preset.audio.fadeIn * scale;
    const fadeOut = preset.audio.fadeOut * scale;

    const chain = [
      `atrim=start=${n(start, 6)}:end=${n(start + used, 6)}`,
      "asetpts=PTS-STARTPTS",
      "aresample=48000",
    ];
    if (needsLoop) {
      // repete o trecho inteiro quantas vezes for preciso e corta na duração do vídeo
      chain.push(
        `aloop=loop=-1:size=${Math.round(used * 48000)}`,
        `atrim=end=${n(total, 6)}`,
        "asetpts=PTS-STARTPTS",
      );
    }
    if (fadeIn > 0) chain.push(`afade=t=in:st=0:d=${n(fadeIn, 6)}`);
    if (fadeOut > 0) chain.push(`afade=t=out:st=${n(audible - fadeOut, 6)}:d=${n(fadeOut, 6)}`);
    if (preset.audio.volume !== 1) chain.push(`volume=${n(preset.audio.volume)}`);
    const ducking = preset.audio.clipDucking;
    if (clipAudio.length > 0 && ducking < 1) {
      // abaixa a música enquanto toca o som de um clipe, com rampa para não dar salto
      const ramp = Math.max(0.25, transitionSeconds);
      const windows = clipAudio
        .map((c) => `clip(min((t-${n(c.start, 4)})/${n(ramp, 3)},(${n(c.start + c.length, 4)}-t)/${n(ramp, 3)}),0,1)`)
        .join("+");
      chain.push(`volume=${quote(`1-${n(1 - ducking, 3)}*min(1,${windows})`)}:eval=frame`);
    }
    // completa com silêncio até a duração exata do vídeo (diferenças de arredondamento de quadro)
    chain.push(`apad=whole_dur=${n(total, 6)}`);
    audioLabel = clipAudio.length > 0 ? "amus" : "aout";
    parts.push(`[${inputIndex}:a]${chain.join(",")}[${audioLabel}]`);
  } else if (clipAudio.length > 0) {
    // sem música: base de silêncio com a duração do vídeo, para o som dos clipes entrar no ponto certo
    audioLabel = "amus";
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=end=${n(total, 6)}[${audioLabel}]`);
  }

  if (clipAudio.length > 0) {
    const labels: string[] = [];
    for (const c of clipAudio) {
      const last = c.index === segments.length - 1;
      // entra e sai junto com a transição de vídeo; sem transição, um fade curto evita estalo
      const fadeIn = c.index === 0 ? 0.02 : Math.max(0.02, c.fadeIn);
      const fadeOut = last ? 0.02 : Math.max(0.02, c.fadeOut);
      const delay = Math.round(c.start * 1000);
      const chain = [
        `atrim=end=${n(c.length, 6)}`,
        "asetpts=PTS-STARTPTS",
        "aresample=48000",
        "aformat=sample_fmts=fltp:channel_layouts=stereo",
        `volume=${n(c.volume, 3)}`,
        `afade=t=in:st=0:d=${n(fadeIn, 4)}`,
        `afade=t=out:st=${n(Math.max(0, c.length - fadeOut), 4)}:d=${n(fadeOut, 4)}`,
      ];
      if (delay > 0) chain.push(`adelay=delays=${delay}:all=1`);
      const label = `ac${c.index}`;
      parts.push(`[${c.index}:a]${chain.join(",")}[${label}]`);
      labels.push(`[${label}]`);
    }
    // soma sem normalizar (cada fonte mantém o volume) e limita picos para não distorcer
    parts.push(
      `[${audioLabel}]${labels.join("")}amix=inputs=${labels.length + 1}:duration=first:normalize=0:dropout_transition=0,` +
        `alimiter=limit=0.97:level=false,atrim=end=${n(total, 6)}[aout]`,
    );
    audioLabel = "aout";
  }

  return { graph: parts.join(";"), videoLabel, audioLabel };
}
