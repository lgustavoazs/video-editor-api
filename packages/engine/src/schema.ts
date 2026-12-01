import { ALL_TRANSITIONS } from "./transitions.js";

const HEX_COLOR = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" } as const;
const ROLE = { type: "string", enum: ["brand", "partner"] } as const;

const textStyle = {
  font: { type: "string", enum: ["sans", "sans-bold"], default: "sans-bold", title: "Fonte" },
  size: {
    type: "number", minimum: 0.015, maximum: 0.15, default: 0.04,
    title: "Tamanho", description: "Fração da altura do quadro",
  },
  color: { ...HEX_COLOR, default: "#ffffff", title: "Cor" },
  position: { type: "string", enum: ["top", "center", "bottom"], default: "bottom", title: "Posição" },
  box: { type: "boolean", default: true, title: "Fundo atrás do texto" },
  boxColor: { ...HEX_COLOR, default: "#000000", title: "Cor do fundo" },
  boxOpacity: { type: "number", minimum: 0, maximum: 1, default: 0.5, title: "Opacidade do fundo" },
} as const;

const card = (extra: Record<string, unknown> = {}) => ({
  type: ["object", "null"],
  additionalProperties: false,
  required: ["role"],
  properties: {
    role: { ...ROLE, title: "Logo usada" },
    duration: { type: "number", minimum: 0.8, maximum: 10, default: 2, title: "Duração (s)" },
    background: { ...HEX_COLOR, default: "#000000", title: "Cor de fundo" },
    width: {
      type: "number", minimum: 0.1, maximum: 0.9, default: 0.5,
      title: "Largura da logo", description: "Fração da largura do quadro",
    },
    caption: { type: "string", maxLength: 60, title: "Texto abaixo da logo" },
    captionColor: { ...HEX_COLOR, default: "#ffffff", title: "Cor do texto" },
    ...extra,
  },
});

const filter = (
  type: string,
  title: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  type: "object",
  title,
  description,
  additionalProperties: false,
  required: ["type", ...required],
  properties: { type: { const: type }, ...properties },
});

/**
 * JSON Schema dos presets. É a fonte única das faixas válidas:
 * valida os arquivos de presets/ e alimenta o editor visual.
 */
export const presetSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://video-editor-api/preset.schema.json",
  title: "Preset de estilo",
  type: "object",
  additionalProperties: false,
  required: ["id", "version", "name", "photo", "motion", "transition", "timing"],
  properties: {
    id: { type: "string", pattern: "^[a-z0-9-]+$", maxLength: 40, title: "Identificador" },
    version: { type: "integer", minimum: 1, title: "Versão" },
    name: { type: "string", minLength: 1, maxLength: 60, title: "Nome" },
    description: { type: "string", maxLength: 300, title: "Descrição" },
    extends: { type: "string", pattern: "^[a-z0-9-]+$", title: "Herda de" },

    photo: {
      type: "object",
      title: "Foto e clipe", description: "Enquadramento e filtros de cor valem para fotos e clipes de vídeo",
      additionalProperties: false,
      properties: {
        fit: {
          type: "string", enum: ["cover", "contain", "auto"], default: "auto", title: "Enquadramento",
          description:
            "Cortar preenche o quadro; Mostrar inteira põe a foto sobre um fundo; Automático escolhe pelo formato da foto (cover, contain, auto)",
        },
        autoThreshold: {
          type: "number", minimum: 0, maximum: 1, default: 0.5, title: "Limite do modo auto",
          description: "Se o corte removeria mais que esta fração da foto, mostra a foto inteira",
        },
        background: {
          type: "object",
          title: "Fundo do modo contain",
          additionalProperties: false,
          default: {},
          properties: {
            type: { type: "string", enum: ["blur", "color"], default: "blur", title: "Tipo de fundo" },
            blur: { type: "number", minimum: 0, maximum: 100, default: 40, title: "Desfoque" },
            darken: { type: "number", minimum: 0, maximum: 0.9, default: 0.35, title: "Escurecimento" },
            color: { ...HEX_COLOR, default: "#000000", title: "Cor do fundo" },
          },
        },
        filters: {
          type: "array",
          title: "Filtros",
          default: [],
          maxItems: 12,
          items: {
            type: "object",
            required: ["type"],
            discriminator: { propertyName: "type" },
            oneOf: [
              filter("color", "Cor", "Ajustes básicos da imagem. Costuma vir antes dos outros filtros.", {
                brightness: {
                  type: "number", minimum: -1, maximum: 1, default: 0, title: "Brilho",
                  description: "0 mantém. Positivo clareia a imagem inteira (0,05 já ajuda fotos escuras); negativo escurece. Valores altos lavam as cores.",
                },
                contrast: {
                  type: "number", minimum: 0, maximum: 2, default: 1, title: "Contraste",
                  description: "1 mantém. Acima de 1 deixa os claros mais claros e os escuros mais escuros (1,1 a 1,2 dá força); abaixo de 1 a imagem fica suave, meio apagada.",
                },
                saturation: {
                  type: "number", minimum: 0, maximum: 3, default: 1, title: "Saturação",
                  description: "1 mantém. Acima de 1 as cores ficam mais vivas (1,2 para comida e natureza); abaixo de 1 elas se apagam; 0 é preto e branco.",
                },
                temperature: {
                  type: "number", minimum: -1, maximum: 1, default: 0, title: "Temperatura",
                  description: "0 mantém. Positivo esquenta (amarelado), bom para pôr do sol e clima aconchegante; negativo esfria (azulado), bom para clima noturno ou corporativo.",
                },
              }),
              filter("curves", "Curvas", "Curvas de tom prontas, que mudam o caráter da imagem de uma vez (ex.: Vintage desbota e esquenta os tons).", {
                preset: {
                  title: "Curva",
                  type: "string",
                  enum: [
                    "vintage", "cross_process", "darker", "lighter", "increase_contrast",
                    "linear_contrast", "medium_contrast", "strong_contrast", "negative", "color_negative",
                  ],
                },
              }, ["preset"]),
              filter("grayscale", "Preto e branco", "Tira as cores da imagem.", {
                amount: {
                  type: "number", minimum: 0, maximum: 1, default: 1, title: "Intensidade",
                  description: "1 é preto e branco total; 0,5 deixa metade das cores, um visual desbotado.",
                },
              }),
              filter("sepia", "Sépia", "Tom marrom de fotografia antiga.", {
                amount: {
                  type: "number", minimum: 0, maximum: 1, default: 1, title: "Intensidade",
                  description: "1 é sépia total; 0,2 a 0,4 dá só um toque envelhecido.",
                },
              }),
              filter("lut", "LUT (.cube)", "Arquivo de gradação de cor, como os usados em editores profissionais: reproduz um visual pronto com fidelidade.", {
                file: { type: "string", pattern: "^[a-z0-9-]+\\.cube$", title: "Arquivo em presets/luts" },
              }, ["file"]),
              filter("vignette", "Vinheta", "Escurece as bordas e leva o olhar para o centro da imagem.", {
                strength: {
                  type: "number", minimum: 0, maximum: 1, default: 0.3, title: "Força",
                  description: "0,2 a 0,3 é discreto; acima de 0,6 as bordas ficam bem escuras.",
                },
              }),
              filter("grain", "Grão de filme", "Granulado de filme fotográfico: dá textura e clima analógico.", {
                amount: {
                  type: "number", minimum: 0, maximum: 100, default: 10, title: "Quantidade",
                  description: "5 a 10 é sutil; acima de 20 fica marcante. Grão forte aumenta muito o tamanho do vídeo.",
                },
              }),
              filter("blur", "Desfoque", "Desfoca a imagem inteira. Use pouco, para um clima de sonho.", {
                radius: {
                  type: "number", minimum: 0, maximum: 50, default: 4, title: "Raio",
                  description: "Em pixels do vídeo. 1 a 3 suaviza; acima de 10 a foto deixa de ser reconhecível.",
                },
              }),
              filter("sharpen", "Nitidez", "Realça os contornos; ajuda fotos levemente fora de foco.", {
                amount: {
                  type: "number", minimum: 0, maximum: 2, default: 0.6, title: "Quantidade",
                  description: "0,3 a 0,8 é natural; acima de 1,5 aparecem halos e ruído.",
                },
              }),
              filter("clarity", "Clareza (contraste local)", "Realça a textura e os detalhes (pele, tecido, folhas) sem mudar as cores.", {
                amount: {
                  type: "number", minimum: 0, maximum: 2, default: 0.5, title: "Quantidade",
                  description: "0,3 a 0,6 é natural; valores altos ficam artificiais.",
                },
              }),
            ],
          },
        },
      },
    },

    motion: {
      type: "object",
      title: "Movimento",
      additionalProperties: false,
      required: ["type"],
      properties: {
        type: { type: "string", enum: ["kenburns", "none"], title: "Tipo de movimento" },
        zoomFrom: { type: "number", minimum: 1, maximum: 3, default: 1, title: "Zoom inicial" },
        zoomTo: { type: "number", minimum: 1, maximum: 3, default: 1.12, title: "Zoom final" },
        direction: {
          type: "string", enum: ["in", "out", "alternate"], default: "alternate", title: "Direção do zoom",
        },
        pan: {
          type: "string", enum: ["none", "left", "right", "up", "down", "alternate"], default: "none",
          title: "Deslocamento", description: "Só tem efeito quando o zoom é maior que 1",
        },
      },
    },

    transition: {
      type: "object",
      title: "Transição",
      additionalProperties: false,
      required: ["duration"],
      anyOf: [{ required: ["type"] }, { required: ["types"] }],
      properties: {
        type: { type: "string", enum: ALL_TRANSITIONS, title: "Tipo (único)" },
        types: {
          type: "array", minItems: 1, maxItems: 20, title: "Tipos (lista)",
          items: { type: "string", enum: ALL_TRANSITIONS },
        },
        order: {
          type: "string", enum: ["cycle", "random"], default: "cycle", title: "Ordem da lista",
          description: "Rodízio percorre a lista em ordem; Sorteio escolhe ao acaso, sempre igual para a mesma semente",
        },
        seed: { type: "integer", minimum: 0, maximum: 4294967295, default: 1, title: "Semente do sorteio" },
        duration: { type: "number", minimum: 0, maximum: 3, title: "Duração (s)" },
      },
    },

    timing: {
      type: "object",
      title: "Ritmo",
      description:
        "A duração do vídeo vem do pedido: o trecho escolhido da música ou, sem música, a duração informada. O estilo define quanto tempo cada foto pode ficar na tela.",
      additionalProperties: false,
      required: ["perPhotoMin", "perPhotoMax"],
      properties: {
        perPhotoMin: {
          type: "number", minimum: 0.2, maximum: 60, title: "Mínimo por foto (s)",
          description: "Menor tempo de cada foto na tela. Com fotos demais para a duração, o pedido é recusado e a mensagem diz quantas cabem.",
        },
        perPhotoMax: {
          type: "number", minimum: 0.2, maximum: 60, title: "Máximo por foto (s)",
          description: "Maior tempo de cada foto na tela. Com poucas fotos para a duração, o vídeo fica mais curto (com aviso) para não passar deste tempo.",
        },
      },
    },

    audio: {
      type: "object",
      title: "Áudio",
      additionalProperties: false,
      default: {},
      properties: {
        fadeIn: { type: "number", minimum: 0, maximum: 10, default: 0.5, title: "Fade de entrada (s)" },
        fadeOut: { type: "number", minimum: 0, maximum: 10, default: 1.5, title: "Fade de saída (s)" },
        volume: { type: "number", minimum: 0, maximum: 2, default: 1, title: "Volume" },
        clipDucking: {
          type: "number", minimum: 0, maximum: 1, default: 0.35, title: "Música durante clipes com som",
          description: "Volume da música (fração) enquanto toca o som original de um clipe; 1 não abaixa",
        },
      },
    },

    letterbox: {
      type: "number", minimum: 0, maximum: 0.25, default: 0, title: "Barras de cinema",
      description:
        "Faixas pretas em cima e embaixo, como num filme de cinema em tela larga. O valor é a altura de cada faixa, como fração da altura do quadro (0,08 é discreto). Num vídeo em pé, elas cobrem parte da foto.",
    },

    text: {
      type: ["object", "null"],
      title: "Texto",
      additionalProperties: false,
      default: null,
      properties: {
        title: {
          type: ["object", "null"],
          title: "Título",
          additionalProperties: false,
          default: null,
          properties: {
            ...textStyle,
            position: { ...textStyle.position, default: "top" },
            size: { ...textStyle.size, default: 0.05 },
            start: { type: "number", minimum: 0, maximum: 60, default: 0.3, title: "Início (s)" },
            duration: { type: "number", minimum: 0.5, maximum: 60, default: 3.5, title: "Duração (s)" },
            fade: { type: "number", minimum: 0, maximum: 3, default: 0.4, title: "Fade (s)" },
          },
        },
        caption: {
          type: ["object", "null"],
          title: "Legenda por item",
          additionalProperties: false,
          default: null,
          properties: { ...textStyle },
        },
      },
    },

    branding: {
      type: ["object", "null"],
      title: "Logos",
      additionalProperties: false,
      default: null,
      properties: {
        watermark: {
          type: ["object", "null"],
          title: "Marca d'água",
          additionalProperties: false,
          default: null,
          required: ["role"],
          properties: {
            role: { ...ROLE, title: "Logo usada" },
            position: {
              type: "string",
              enum: ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"],
              default: "top-right",
              title: "Posição",
            },
            width: {
              type: "number", minimum: 0.04, maximum: 0.6, default: 0.16,
              title: "Largura", description: "Fração da largura do quadro",
            },
            opacity: { type: "number", minimum: 0.05, maximum: 1, default: 0.9, title: "Opacidade" },
            margin: {
              type: "number", minimum: 0, maximum: 0.2, default: 0.02,
              title: "Margem extra", description: "Somada à zona segura da plataforma",
            },
          },
        },
        intro: { ...card(), title: "Cartão de abertura", default: null },
        outro: { ...card(), title: "Cartão de encerramento", default: null },
        between: {
          ...card({
            every: {
              type: "integer", minimum: 1, maximum: 30, default: 3,
              title: "A cada quantos itens",
            },
          }),
          title: "Cartão entre itens",
          default: null,
        },
      },
    },
  },
} as const;
