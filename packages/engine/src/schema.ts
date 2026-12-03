import { ALL_TRANSITIONS } from "./transitions.js";

const HEX_COLOR = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" } as const;
const ROLE = { type: "string", enum: ["brand", "partner"] } as const;

/** Transição própria de entrada ou de saída de um cartão. Desligada: fade com a duração das transições do estilo. */
const cardTransition = (title: string, description: string) => ({
  type: ["object", "null"],
  title,
  description,
  additionalProperties: false,
  default: null,
  required: ["type"],
  properties: {
    type: { type: "string", enum: ALL_TRANSITIONS, default: "fade", title: "Tipo", "x-preview": "transition" },
    duration: { type: "number", minimum: 0.1, maximum: 3, default: 0.6, title: "Duração (s)" },
  },
});

/** Logo menor, abaixo da principal, nos cartões de abertura e encerramento. */
const secondaryLogo = {
  type: ["object", "null"],
  title: "Logo secundária (miniatura abaixo)",
  description: "Mostra a outra logo pequena, abaixo da principal; o texto do cartão fica entre as duas (ex.: \"Apoio\").",
  additionalProperties: false,
  default: null,
  required: ["role"],
  properties: {
    role: { ...ROLE, default: "partner", title: "Logo usada" },
    width: {
      type: "number", minimum: 0.05, maximum: 0.4, default: 0.18,
      title: "Largura da miniatura", description: "Fração da largura do quadro",
    },
  },
} as const;

const watermark = (title: string, defaultRole: "brand" | "partner", defaultPosition: string) => ({
  type: ["object", "null"],
  title,
  additionalProperties: false,
  default: null,
  required: ["role"],
  properties: {
    role: { ...ROLE, default: defaultRole, title: "Logo usada" },
    position: {
      type: "string",
      enum: ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"],
      default: defaultPosition,
      title: "Posição",
    },
    width: {
      type: "number", minimum: 0.04, maximum: 0.6, default: 0.16,
      title: "Largura", description: "Fração da largura do quadro",
    },
    opacity: { type: "number", minimum: 0.05, maximum: 1, default: 0.9, title: "Opacidade" },
    edge: {
      type: "string", enum: ["post", "safe", "edge"], default: "post", title: "Distância da borda",
      "x-labels": { post: "Post comum", safe: "Segura (anúncio)", edge: "Na borda" },
      description:
        "Quanto a logo se afasta das bordas para não ficar sob a interface da rede (nome, legenda, botões). Post comum: perto das bordas, fora da legenda (Reels: 12% no topo, 18% embaixo, 3% nas laterais). Segura: as margens dos anúncios da Meta (14%, 35% e 6%). Na borda: só a margem extra, para vídeos que não vão para Reels, TikTok ou Shorts (WhatsApp, download). Em vídeo vertical, evite o canto inferior direito: os botões de curtir e compartilhar ficam ali.",
    },
    margin: {
      type: "number", minimum: 0, maximum: 0.2, default: 0.015,
      title: "Margem extra", description: "Somada à distância da borda, em fração da largura do quadro",
    },
  },
});

/** Campos que só valem para alguns efeitos do cartão entre itens (o editor esconde os outros). */
const onlyCard = { "x-onlyWhen": { effect: ["card"] } } as const;
const onlyOverPhoto = { "x-onlyWhen": { effect: ["overlay", "blurred"] } } as const;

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

const card = (extra: Record<string, unknown> = {}, minDuration = 0.8) => ({
  type: ["object", "null"],
  additionalProperties: false,
  required: ["role"],
  properties: {
    role: { ...ROLE, title: "Logo usada" },
    duration: { type: "number", minimum: minDuration, maximum: 10, default: 2, title: "Duração (s)" },
    background: { ...HEX_COLOR, default: "#000000", title: "Cor de fundo" },
    width: {
      type: "number", minimum: 0.1, maximum: 0.9, default: 0.5,
      title: "Largura da logo", description: "Fração da largura do quadro",
    },
    caption: {
      type: "string", maxLength: 60, title: "Texto do cartão",
      description: "Aparece abaixo da logo (ou entre as duas logos). Cada vídeo pode trocar este texto.",
    },
    captionColor: { ...HEX_COLOR, default: "#ffffff", title: "Cor do texto" },
    ...extra,
  },
});

/** Cartão entre itens: o cartão comum mais os efeitos sobre a foto e a opção de alternar as logos. */
const betweenBase = card(
  {
    effect: {
      type: "string", enum: ["card", "overlay", "blurred"], default: "card", title: "Efeito",
      description:
        "Cartão: fundo de cor com a logo, entre dois itens. Logo sobre a passagem: as duas fotos se misturam com a logo por cima, sem fundo. Logo sobre fundo desfocado: a foto seguinte entra desfocada com a logo por cima e fica nítida no fim.",
      "x-preview": "effect",
    },
    every: {
      type: "integer", minimum: 1, maximum: 30, default: 3,
      title: "A cada quantos itens",
    },
    motion: {
      type: "string", enum: ["rise", "zoom", "none"], default: "rise", title: "Movimento da logo",
      ...onlyOverPhoto,
    },
    opacity: {
      type: "number", minimum: 0.1, maximum: 1, default: 0.85, title: "Opacidade da logo",
      ...onlyOverPhoto,
    },
    blur: {
      type: "boolean", default: true, title: "Desfocar as fotos durante o efeito",
      ...onlyOverPhoto,
    },
    transitionIn: {
      ...cardTransition("Transição de entrada própria", "Desligada: fade com a duração das transições do estilo."),
      ...onlyCard,
    },
    transitionOut: {
      ...cardTransition("Transição de saída própria", "Desligada: fade com a duração das transições do estilo."),
      ...onlyCard,
    },
  },
  0.6,
);
const betweenCard = {
  ...betweenBase,
  title: "Cartão entre itens",
  default: null,
  properties: {
    ...betweenBase.properties,
    role: {
      type: "string", enum: ["brand", "partner", "alternate"], title: "Logo usada",
      "x-labels": { alternate: "Alternar (marca, parceiro, marca…)" },
      description: "Alternar: marca, parceiro, marca… a cada vez. Com uma logo só no pedido, usa a que vier.",
    },
    background: { ...betweenBase.properties.background, ...onlyCard },
    caption: { ...betweenBase.properties.caption, ...onlyCard },
    captionColor: { ...betweenBase.properties.captionColor, ...onlyCard },
  },
};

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
        perPhotoIdeal: {
          type: ["number", "null"], minimum: 0.2, maximum: 60, default: null, title: "Tempo ideal por foto (s)",
          "x-onValue": 3,
          "x-offLabel": "Não definido: vale o meio da faixa entre o mínimo e o máximo.",
          description:
            "Quanto tempo cada foto fica na tela quando o vídeo não tem música: o site sugere a duração do vídeo a partir dele (fotos × tempo ideal, mais cartões e efeitos de logo), e a amostra desta aba também usa. Precisa ficar entre o mínimo e o máximo por foto. Com música, a duração vem do trecho escolhido.",
        },
        sync: {
          type: ["object", "null"],
          title: "Sincronizar com a música",
          description:
            "As fotos trocam numa batida da música (a transição termina nela). Sem música, ou em música sem batida clara, volta à divisão igual (com aviso).",
          additionalProperties: false,
          default: null,
          properties: {
            every: {
              type: "string", enum: ["auto", "1", "2", "4", "8"], default: "auto", title: "Trocar de foto a cada",
              "x-labels": { auto: "Automático", "1": "1 batida", "2": "2 batidas", "4": "4 batidas (1 compasso)", "8": "8 batidas (2 compassos)" },
              description:
                "Automático: cada foto fica um número inteiro de batidas, dentro do mínimo e do máximo por foto, preenchendo o trecho. Valor fixo: todas as fotos ficam o mesmo número de batidas, e o vídeo pode acabar antes da música.",
            },
            cut: {
              type: "string", enum: ["cut", "fast", "style"], default: "cut", title: "Passagem na batida",
              "x-labels": { cut: "Corte seco", fast: "Rápida (0,15 s)", style: "A transição do estilo" },
              description:
                "Corte seco: a foto troca de uma vez, no quadro da batida (mais impacto). Rápida: a transição do estilo comprimida, terminando na batida. A do estilo: transições normais (para músicas calmas). Cartões e efeitos de logo mantêm as transições deles.",
            },
            flash: {
              type: "boolean", default: false, title: "Clarão no corte",
              description: "Um flash branco de 3 quadros em cada troca de foto na batida.",
            },
            pulse: {
              type: "string", enum: ["off", "bar", "beat"], default: "off", title: "Pulso na batida",
              "x-labels": { off: "Desligado", bar: "No começo de cada compasso", beat: "Em toda batida" },
              description: "Um pequeno zoom que sobe na batida e volta suave, nas fotos.",
            },
            pulseStrength: {
              type: "number", minimum: 0.01, maximum: 0.1, default: 0.04, title: "Força do pulso",
              description: "Quanto a foto se aproxima no pulso (0,04 = 4%).",
              "x-onlyWhen": { pulse: ["bar", "beat"] },
            },
          },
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
        watermark: watermark("Marca d'água", "brand", "top-right"),
        watermark2: {
          ...watermark("Segunda marca d'água", "partner", "top-left"),
          description: "Para mostrar as duas logos ao mesmo tempo, cada uma num canto. Use a outra logo da primeira marca d'água.",
        },
        intro: {
          ...card({
            secondary: secondaryLogo,
            transitionOut: cardTransition("Transição de saída própria", "Desligada: fade com a duração das transições do estilo."),
          }),
          title: "Cartão de abertura",
          default: null,
        },
        outro: {
          ...card({
            secondary: secondaryLogo,
            transitionIn: cardTransition("Transição de entrada própria", "Desligada: fade com a duração das transições do estilo."),
          }),
          title: "Cartão de encerramento",
          default: null,
        },
        between: betweenCard,
      },
    },
  },
} as const;
