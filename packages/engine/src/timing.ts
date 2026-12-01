import { EngineError } from "./errors.js";

/** Aceita segundos (número ou "42.5") ou "mm:ss(.mmm)" / "hh:mm:ss(.mmm)". */
export function parseTime(value: number | string, field = "tempo"): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      throw new EngineError("invalid_time", `${field}: valor inválido`, { value });
    }
    return value;
  }
  const s = value.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
  if (!m) {
    throw new EngineError("invalid_time", `${field}: use segundos ou "mm:ss.mmm"`, { value });
  }
  const hours = m[1] ? Number(m[1]) : 0;
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  if (seconds >= 60 || (m[1] !== undefined && minutes >= 60)) {
    throw new EngineError("invalid_time", `${field}: minutos/segundos devem ser menores que 60`, { value });
  }
  return hours * 3600 + minutes * 60 + seconds;
}

export interface AudioSegmentInput {
  start?: number | string;
  end?: number | string;
  duration?: number | string;
  loop?: boolean;
}

export interface AudioSegment {
  start: number;
  end: number;
  length: number;
  loop: boolean;
}

export const MIN_SEGMENT_SECONDS = 3;

/** Resolve e valida o trecho do áudio contra a duração real da faixa. */
export function resolveAudioSegment(input: AudioSegmentInput, trackDuration: number): AudioSegment {
  if (input.end !== undefined && input.duration !== undefined) {
    throw new EngineError("invalid_audio_segment", '"end" e "duration" são mutuamente exclusivos');
  }
  const start = input.start === undefined ? 0 : parseTime(input.start, "audio.start");
  if (start >= trackDuration) {
    throw new EngineError("audio_segment_out_of_range", "audio.start está além do fim da faixa", {
      start,
      trackDuration,
    });
  }
  let end = trackDuration;
  if (input.end !== undefined) end = parseTime(input.end, "audio.end");
  else if (input.duration !== undefined) end = start + parseTime(input.duration, "audio.duration");

  if (end <= start) {
    throw new EngineError("invalid_audio_segment", "audio.end deve ser maior que audio.start", { start, end });
  }
  // tolerância de 50 ms para arredondamentos de quem informa a duração da faixa
  if (end > trackDuration + 0.05) {
    throw new EngineError("audio_segment_out_of_range", "O trecho termina depois do fim da faixa", {
      end,
      trackDuration,
    });
  }
  end = Math.min(end, trackDuration);
  const length = end - start;
  if (length < MIN_SEGMENT_SECONDS) {
    throw new EngineError("audio_segment_too_short", `O trecho mínimo é de ${MIN_SEGMENT_SECONDS} s`, {
      length,
      minimum: MIN_SEGMENT_SECONDS,
    });
  }
  return { start, end, length, loop: input.loop ?? false };
}

export type SegmentKind = "photo" | "card" | "clip";

/** Ordem dos segmentos e duração de cada passagem, quando as passagens não são todas iguais. */
export interface TimelineShape {
  /** Tipo de cada segmento, na ordem do vídeo (cartões e clipes na mesma ordem de `cards` e `clips`). */
  kinds: SegmentKind[];
  /** Duração (s) de cada passagem entre dois segmentos (kinds.length - 1). */
  passages: number[];
  /** Duração mínima (s) de cada segmento, além do que as passagens já exigem (ex.: logo sobre a foto). */
  minSeconds?: number[];
}

export interface TimingInput {
  photoCount: number;
  fps: number;
  /** Duração da transição do preset, em segundos. */
  transition: number;
  perPhotoMin: number;
  perPhotoMax: number;
  /** Máximo da plataforma, em segundos. */
  maxDuration: number;
  mode: "audio" | "fixed";
  /** Obrigatório no modo "fixed". */
  requestedTotal?: number;
  /** Trecho de áudio já resolvido, se houver áudio. */
  segment?: AudioSegment;
  /** Duração (s) de cada cartão de logo que entra na linha do tempo. */
  cards?: number[];
  /** Duração (s) do trecho usado de cada clipe de vídeo, na ordem da linha do tempo. */
  clips?: number[];
  /** Sem ela, todas as passagens duram `transition`. */
  timeline?: TimelineShape;
  /** Batidas da música: com elas, as fotos trocam numa batida (a transição termina nela). */
  beats?: BeatGrid;
}

/** Batidas da música, em segundos a partir do início do vídeo. */
export interface BeatGrid {
  times: number[];
  /** Intervalo entre batidas (s), para estender a grade além das batidas listadas. */
  period: number;
  /** Índice da primeira batida que abre um compasso de 4. */
  downbeat: number;
  /** Trocar de foto a cada N batidas, ou "auto" (número inteiro de batidas que preenche o trecho). */
  every: "auto" | 1 | 2 | 4 | 8;
}

export interface TimingResult {
  /** Duração final do vídeo, em segundos (múltiplo exato de 1/fps). */
  total: number;
  totalFrames: number;
  /** Quadros de cada foto (podem diferir em 1 para a soma fechar exata). */
  photoFrames: number[];
  /** Quadros de cada cartão, na ordem recebida. */
  cardFrames: number[];
  /** Quadros de cada clipe, na ordem recebida. */
  clipFrames: number[];
  /** Quadros da transição do preset (passagem comum entre dois itens). */
  transitionFrames: number;
  /** Quadros de cada passagem da linha do tempo. */
  passageFrames: number[];
  /** Tempo médio em que cada foto fica visível sem estar em transição. */
  visiblePerPhoto: number;
  warnings: string[];
  /** Com batidas: quantas batidas cada foto ocupou (na ordem das fotos). */
  beatsPerPhoto?: number[];
}

/**
 * Regra de duração proporcional (seção 9 do documento de projeto).
 *
 * A linha do tempo tem S segmentos (N fotos + K cartões e clipes) unidos por S-1
 * passagens que se sobrepõem (soma P). Cartões e clipes têm duração fixa C (soma);
 * as fotos dividem o resto: cada uma dura d = (T + P - C) / N e fica visível d - t,
 * com t a transição do preset. Com passagens iguais, P = (S-1)·t.
 *
 * Sem fotos, a duração do vídeo é a soma dos clipes e cartões (menos as passagens).
 */
export function computeTiming(input: TimingInput): TimingResult {
  const { photoCount: n, fps, perPhotoMin, perPhotoMax, maxDuration, mode, segment } = input;
  const cards = input.cards ?? [];
  const clips = input.clips ?? [];
  if (!Number.isInteger(n) || n < 0 || n + clips.length < 1) {
    throw new EngineError("no_photos", "Informe ao menos um item (foto ou clipe)");
  }
  const warnings: string[] = [];
  const k = cards.length + clips.length;
  const segments = n + k;
  const t = segments > 1 ? input.transition : 0;
  const transitionFrames = Math.round(t * fps);

  // Sem forma informada, todas as passagens são iguais (a ordem não importa para as contas).
  const shape: TimelineShape = input.timeline ?? {
    kinds: [...cards.map(() => "card" as const), ...Array.from({ length: n }, () => "photo" as const), ...clips.map(() => "clip" as const)],
    passages: Array.from({ length: Math.max(0, segments - 1) }, () => t),
  };
  const count = (kind: SegmentKind) => shape.kinds.filter((x) => x === kind).length;
  if (
    shape.kinds.length !== segments ||
    count("photo") !== n ||
    count("card") !== cards.length ||
    count("clip") !== clips.length ||
    shape.passages.length !== Math.max(0, segments - 1)
  ) {
    throw new EngineError("internal_error", "Linha do tempo inconsistente com as contagens de fotos, cartões e clipes");
  }
  const passageFrames = shape.passages.map((p) => Math.round(p * fps));
  const passageTotal = passageFrames.reduce((a, b) => a + b, 0);
  // Cada segmento precisa caber entre as suas duas passagens (e o mínimo extra, se houver).
  // Sem forma informada, vale a regra de sempre: todo segmento cabe entre duas transições.
  const minFrames = shape.kinds.map((_, i) =>
    input.timeline
      ? Math.max((passageFrames[i - 1] ?? 0) + (passageFrames[i] ?? 0) + 1, Math.ceil((shape.minSeconds?.[i] ?? 0) * fps - 1e-6))
      : 2 * transitionFrames + 1,
  );

  const cardFrames: number[] = [];
  const clipFrames: number[] = [];
  const photoMin: number[] = [];
  let cardIndex = 0;
  let clipIndex = 0;
  shape.kinds.forEach((kind, i) => {
    if (kind === "card") {
      cardFrames.push(Math.max(Math.round(cards[cardIndex++]! * fps), minFrames[i]!));
    } else if (kind === "clip") {
      const c = clips[clipIndex];
      // Clipes não são esticados: quadros a mais não existem no arquivo.
      const frames = Math.floor(c! * fps + 1e-6);
      if (frames < minFrames[i]!) {
        const minimum = Math.ceil((minFrames[i]! / fps) * 100) / 100;
        throw new EngineError(
          "clip_too_short",
          `O clipe ${clipIndex + 1} tem ${c!.toFixed(2)} s; com as transições em volta dele, o mínimo é ${minimum} s.`,
          { clip: clipIndex, length: c, minimum },
        );
      }
      clipFrames.push(frames);
      clipIndex++;
    } else {
      photoMin.push(minFrames[i]!);
    }
  });
  const fixedFrames = [...cardFrames, ...clipFrames].reduce((a, b) => a + b, 0);
  const fixedTotal = fixedFrames / fps;

  // Só clipes (e cartões): a duração é a deles.
  if (n === 0) {
    const totalFrames = fixedFrames - passageTotal;
    const total = totalFrames / fps;
    if (total > maxDuration + 1e-6) {
      throw new EngineError(
        "video_too_long",
        `Os clipes e cartões somam ${total.toFixed(2)} s; o máximo da plataforma é ${maxDuration} s.`,
        { total, maxDuration },
      );
    }
    if (mode === "audio" && !segment) {
      throw new EngineError("audio_required", 'O modo de duração "audio" exige uma faixa de áudio');
    }
    if (mode === "fixed" && input.requestedTotal !== undefined && Math.abs(input.requestedTotal - total) > 1 / fps) {
      warnings.push(`Sem fotos, a duração é a soma dos clipes e cartões: ${total.toFixed(2)} s.`);
    }
    if (segment && segment.length < total - 1e-6 && !segment.loop) {
      throw new EngineError(
        "audio_segment_too_short",
        "O trecho de áudio é mais curto que os clipes. Aumente o trecho ou use loop.",
        { segmentLength: segment.length, requestedTotal: total },
      );
    }
    return {
      total, totalFrames, photoFrames: [], cardFrames, clipFrames, transitionFrames, passageFrames, visiblePerPhoto: 0, warnings,
    };
  }

  let total: number;
  if (mode === "audio") {
    if (!segment) {
      throw new EngineError("audio_required", 'O modo de duração "audio" exige uma faixa de áudio');
    }
    total = segment.length;
    if (total > maxDuration) {
      warnings.push(
        `O trecho de áudio (${total.toFixed(2)} s) excede o máximo da plataforma (${maxDuration} s) e foi cortado.`,
      );
      total = maxDuration;
    }
  } else {
    if (input.requestedTotal === undefined || !(input.requestedTotal > 0)) {
      throw new EngineError("total_required", 'O modo de duração "fixed" exige a duração total');
    }
    total = input.requestedTotal;
    if (total > maxDuration) {
      warnings.push(
        `A duração pedida (${total.toFixed(2)} s) excede o máximo da plataforma (${maxDuration} s) e foi reduzida.`,
      );
      total = maxDuration;
    }
    if (segment && total > segment.length + 1e-6 && !segment.loop) {
      throw new EngineError(
        "audio_segment_too_short",
        "O trecho de áudio é mais curto que a duração pedida. Aumente o trecho ou use loop.",
        { segmentLength: segment.length, requestedTotal: total },
      );
    }
  }

  if (input.beats) {
    return syncToBeats({
      ...input, shape, total, passageFrames, cardFrames, clipFrames, minFrames, transitionFrames, warnings, beats: input.beats,
    });
  }

  // Tempo visível por foto: (T + P - C - N·t) / N. Com passagens iguais, vira (T + (K-1)·t - C) / N.
  const passageSeconds = passageTotal / fps;
  const available = total + passageSeconds - fixedTotal - n * t;
  let visible = available / n;
  if (visible < perPhotoMin - 1e-6) {
    const maxPhotos = Math.max(0, Math.floor(available / perPhotoMin + 1e-6));
    const missing = n * perPhotoMin - available;
    throw new EngineError(
      "too_many_photos",
      `Fotos demais para ${total.toFixed(2)} s: cada foto ficaria visível por menos de ${perPhotoMin} s` +
        (k > 0 ? ` (cartões e clipes ocupam ${fixedTotal.toFixed(2)} s).` : "."),
      { photoCount: n, maxPhotos, total, missingSeconds: Math.round(missing * 100) / 100 },
    );
  }
  if (visible > perPhotoMax + 1e-6) {
    const reduced = n * (perPhotoMax + t) - passageSeconds + fixedTotal;
    warnings.push(
      `Poucas fotos para ${total.toFixed(2)} s: a duração foi reduzida para ${reduced.toFixed(2)} s ` +
        `(máximo de ${perPhotoMax} s por foto).`,
    );
    total = reduced;
    visible = perPhotoMax;
  }

  // Quantiza em quadros. O total é fixado primeiro e o resto da divisão é distribuído
  // entre as primeiras fotos, para a duração final bater com a pedida.
  const totalFrames = Math.max(
    n * (2 * transitionFrames + 1) + fixedFrames - passageTotal,
    Math.round(total * fps),
  );
  const framesToSplit = totalFrames + passageTotal - fixedFrames;
  const baseFrames = Math.floor(framesToSplit / n);
  const remainder = framesToSplit - baseFrames * n;
  const photoFrames = Array.from({ length: n }, (_, i) => baseFrames + (i < remainder ? 1 : 0));
  // Passagens longas (efeitos de logo, transições dos cartões) exigem fotos mais longas.
  const worst = photoMin.findIndex((min, i) => photoFrames[i]! < min);
  if (worst >= 0) {
    const needed = Math.max(...photoMin) / fps;
    throw new EngineError(
      "too_many_photos",
      `Fotos demais para ${(totalFrames / fps).toFixed(2)} s: as passagens mais longas (efeito de logo ou transições dos cartões) ` +
        `exigem que cada foto dure pelo menos ${needed.toFixed(2)} s, e cada uma teria ${(baseFrames / fps).toFixed(2)} s.`,
      { photoCount: n, maxPhotos: Math.max(0, Math.floor((framesToSplit / Math.max(...photoMin)) + 1e-6)), total: totalFrames / fps },
    );
  }

  return {
    total: totalFrames / fps,
    totalFrames,
    photoFrames,
    cardFrames,
    clipFrames,
    transitionFrames,
    passageFrames,
    visiblePerPhoto: baseFrames / fps - transitionFrames / fps,
    warnings,
  };
}

interface SyncInput extends TimingInput {
  beats: BeatGrid;
  shape: TimelineShape;
  total: number;
  passageFrames: number[];
  cardFrames: number[];
  clipFrames: number[];
  minFrames: number[];
  transitionFrames: number;
  warnings: string[];
}

/**
 * Fotos trocando na batida. Cada segmento i fica inteiro na tela no instante b(i) (fim da
 * passagem que entra nele); a foto i dura b(i+1) - b(i) mais a passagem de entrada.
 * Nas fotos, b(i+1) cai numa batida; cartões e clipes mantêm a duração deles, e a foto
 * seguinte volta para a grade. Com "auto", cada foto recebe um número inteiro de batidas
 * (de 4 em 4 ou de 2 em 2 quando cabe, para cair no compasso), recalculado a cada foto
 * para preencher o trecho. A última foto termina junto com a música.
 */
function syncToBeats(input: SyncInput): TimingResult {
  const { fps, shape, passageFrames: pf, minFrames, warnings, beats } = input;
  const n = input.photoCount;
  const periodF = beats.period * fps;
  const grid = beats.times.map((t) => t * fps);
  const lastGrid = grid.at(-1) ?? 0;
  /** Batida j (em quadros), estendendo a grade além das batidas listadas. */
  const beatAt = (j: number) => (j < grid.length ? grid[j]! : lastGrid + (j - grid.length + 1) * periodF);
  /** Índice da primeira batida a partir de x (quadros), com folga de meio quadro. */
  const indexFrom = (x: number) => {
    let j = 0;
    while (beatAt(j) < x - 0.5) j++;
    return j;
  };
  const totalFrames0 = Math.round(input.total * fps);
  const kinds = shape.kinds;
  const fixedFrames: number[] = [];
  let ci = 0;
  let li = 0;
  for (const kind of kinds) {
    if (kind === "card") fixedFrames.push(input.cardFrames[ci++]!);
    else if (kind === "clip") fixedFrames.push(input.clipFrames[li++]!);
    else fixedFrames.push(0);
  }
  const lastPhoto = kinds.lastIndexOf("photo");
  // Trecho fixo depois da última foto (cartões e clipes finais), em quadros de linha do tempo.
  let tail = 0;
  for (let i = lastPhoto + 1; i < kinds.length; i++) tail += fixedFrames[i]! - (pf[i - 1] ?? 0);

  const minBeats = Math.max(1, Math.ceil(input.perPhotoMin / beats.period - 1e-6));
  const maxBeats = Math.max(minBeats, Math.floor(input.perPhotoMax / beats.period + 1e-6));
  const fixedSpan = kinds.reduce((acc, k, i) => acc + (k === "photo" ? 0 : fixedFrames[i]! - (pf[i - 1] ?? 0)), 0);
  const counts = beats.every === "auto" ? planCounts((totalFrames0 - fixedSpan) / periodF, n, minBeats, maxBeats) : [];

  /** Fotos demais: as trocas na batida passam do fim da música. */
  const tooMany = (): EngineError => {
    const each = beats.every === "auto" ? minBeats : beats.every;
    const maxPhotos = Math.max(1, Math.floor((totalFrames0 - fixedSpan) / (each * periodF)));
    return new EngineError(
      "too_many_photos",
      `Fotos demais para ${input.total.toFixed(2)} s trocando a cada ${each} batida(s) ` +
        `(${(each * beats.period).toFixed(2)} s por foto): cabem ${maxPhotos}.`,
      { photoCount: n, maxPhotos, total: input.total },
    );
  };

  const photoFrames: number[] = [];
  const beatsPerPhoto: number[] = [];
  let b = 0;
  let photosLeft = n;
  for (let i = 0; i < kinds.length; i++) {
    const pIn = pf[i - 1] ?? 0;
    if (kinds[i] !== "photo") {
      b += fixedFrames[i]! - pIn;
      continue;
    }
    // Intervalo mínimo até a próxima troca: a passagem de saída inteira mais um quadro (e o mínimo do efeito).
    const structural = Math.max((pf[i] ?? 0) + 1, minFrames[i]! - pIn);
    let next: number;
    let count: number;
    if (i === lastPhoto) {
      // A última foto termina junto com a música (descontando cartões e clipes finais).
      next = totalFrames0 - tail;
      if (next - b < structural) throw tooMany();
      count = Math.round((next - b) / periodF);
      if (beats.every !== "auto") {
        // valor fixo: termina na batida, e o vídeo pode ficar mais curto que a música
        const j = indexFrom(b);
        const onGrid = Math.round(beatAt(j + beats.every));
        if (onGrid + tail < totalFrames0 - 1) {
          warnings.push(
            `Trocando a cada ${beats.every} batidas, as fotos terminam em ${((onGrid + tail) / fps).toFixed(2)} s; ` +
              "o vídeo foi encurtado para acabar na batida.",
          );
        }
        if (onGrid + tail <= totalFrames0) {
          next = onGrid;
          count = beats.every;
        }
      } else if (next - b > maxBeats * periodF + periodF / 2) {
        // poucas fotos: a última ficaria longa demais; o vídeo acaba na batida do máximo
        const j = indexFrom(b);
        next = Math.round(beatAt(j + maxBeats));
        count = maxBeats;
        warnings.push(
          `Poucas fotos para o trecho: o vídeo foi encurtado para ${((next + tail) / fps).toFixed(2)} s ` +
            `(máximo de ${input.perPhotoMax} s por foto).`,
        );
      }
    } else {
      // Quantas batidas esta foto ocupa (plano do trecho todo, ou o valor fixo).
      count = beats.every === "auto" ? counts[n - photosLeft]! : beats.every;
      // Próxima batida depois de `count` batidas; com 2 ou 4, prefere a que mantém o compasso.
      let j = indexFrom(b + count * periodF - periodF / 2);
      const align = count % 4 === 0 ? 4 : count % 2 === 0 ? 2 : 1;
      if (align > 1) {
        const phase = ((beats.downbeat % align) + align) % align;
        const candidates = [j - 1, j, j + 1].filter((k) => k >= 0 && k % align === phase);
        if (candidates.length) j = candidates.reduce((a, k) => (Math.abs(beatAt(k) - (b + count * periodF)) < Math.abs(beatAt(a) - (b + count * periodF)) ? k : a));
      }
      next = Math.round(beatAt(j));
      while (next - b < structural) next = Math.round(beatAt(++j));
      // a troca passaria do fim da música (sem deixar espaço para a última foto)
      if (next + tail >= totalFrames0) throw tooMany();
    }
    if (next - b < structural) {
      throw new EngineError(
        "too_many_photos",
        `Fotos demais para trocar na batida em ${input.total.toFixed(2)} s: a foto ${photoFrames.length + 1} ficaria com ` +
          `${((next - b) / fps).toFixed(2)} s, menos que as transições em volta dela.`,
        { photoCount: n, maxPhotos: Math.max(1, photoFrames.length), total: input.total },
      );
    }
    photoFrames.push(next - b + pIn);
    beatsPerPhoto.push(Math.max(0, count));
    b = next;
    photosLeft--;
  }
  const totalFrames = b;
  if (totalFrames > totalFrames0 + 1) throw tooMany();
  const avg = photoFrames.reduce((a, x) => a + x, 0) / Math.max(1, photoFrames.length);
  return {
    total: totalFrames / fps,
    totalFrames,
    photoFrames,
    cardFrames: input.cardFrames,
    clipFrames: input.clipFrames,
    transitionFrames: input.transitionFrames,
    passageFrames: pf,
    visiblePerPhoto: (avg - input.transitionFrames) / fps,
    warnings,
    beatsPerPhoto,
  };
}

/**
 * Batidas de cada foto no modo automático: divide as batidas disponíveis em unidades
 * de 4 (compasso), 2 (meio compasso) ou 1, espalhando as sobras de forma regular. Usa a
 * maior unidade em que a foto mais longa não passa de 1,5 vez a mais curta.
 */
export function planCounts(available: number, photos: number, minBeats: number, maxBeats: number): number[] {
  const total = Math.max(photos, Math.floor(available + 1e-6));
  for (const unit of [4, 2, 1]) {
    const units = Math.floor(total / unit);
    if (units < photos) continue;
    const base = Math.floor(units / photos);
    const extra = units - base * photos;
    // sobras espalhadas: a foto k ganha uma unidade a mais quando a conta "vira"
    const counts = Array.from({ length: photos }, (_, k) =>
      (base + (Math.floor(((k + 1) * extra) / photos) - Math.floor((k * extra) / photos))) * unit,
    );
    const lo = Math.min(...counts);
    const hi = Math.max(...counts);
    if (unit > 1 && hi > lo * 1.5) continue;
    if (unit > 1 && lo < minBeats) continue;
    return counts.map((c) => Math.min(maxBeats, Math.max(minBeats, c)));
  }
  return Array.from({ length: photos }, () => Math.max(minBeats, Math.min(maxBeats, Math.floor(total / photos))));
}
