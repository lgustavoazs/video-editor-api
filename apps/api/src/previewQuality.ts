/**
 * Qualidade da pré-visualização (`options.previewQuality` em POST /v1/previews): escala da
 * resolução e quadros por segundo. As chaves são largura-quadros. TEMPORÁRIO: o site oferece
 * as quatro para comparar; depois da escolha, ficam só a escolhida e a atual do editor.
 */
export const PREVIEW_QUALITIES = {
  /** Padrão (amostra da aba Estilos). */
  "540-30": { scale: 0.5, fps: 30, label: "540×960, 30 quadros/s" },
  "378-15": { scale: 0.35, fps: 15, label: "378×672, 15 quadros/s" },
  "270-30": { scale: 0.25, fps: 30, label: "270×480, 30 quadros/s" },
  "270-15": { scale: 0.25, fps: 15, label: "270×480, 15 quadros/s" },
} as const;

export type PreviewQuality = keyof typeof PREVIEW_QUALITIES;
export const DEFAULT_PREVIEW_QUALITY: PreviewQuality = "540-30";
export const PREVIEW_QUALITY_IDS = Object.keys(PREVIEW_QUALITIES) as PreviewQuality[];
