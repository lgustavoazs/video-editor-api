# Contexto do projeto

Site/API que recebe N fotos (+ áudio opcional, com trecho escolhido) e devolve um vídeo curto para redes sociais. Dono: Gustavo (uso próprio na V1; público e cobrança depois).

## Regras que não mudam sem o dono pedir

- **Sem IA em produção.** Todo efeito é determinístico e vem de um **preset JSON** com parâmetros fixos.
- **Sem .NET.** TypeScript em Node.js 22, em tudo.
- **Motor de vídeo: FFmpeg**, sempre chamado com array de argumentos (`spawn`), nunca via shell.
- **Não iniciar implementação de uma fase sem a confirmação do dono.** Primeiro negociar o escopo.
- Fluxo de trabalho: uma branch e um pull request por fase ou correção; `main` é o que vai para produção. O dono dispensou o pedido de autorização para o merge dos pull requests; iniciar uma fase continua exigindo a confirmação dele.
- Textos voltados ao usuário (mensagens de erro, README, comentários) em português.

## Arquitetura

- `packages/engine/src`:
  - `schema.ts`: JSON Schema dos presets (fonte única das faixas válidas; vai alimentar o editor visual).
  - `preset.ts`: tipos, validação (Ajv) e herança (`extends`, um nível). `presetErrors.ts`: traduz cada erro para o nome do campo na tela (títulos do schema) e uma mensagem com a conta e como resolver.
  - `transitions.ts`: as 58 transições do xfade, rodízio e sorteio com semente; confere o que o FFmpeg instalado suporta.
  - `timing.ts`: trecho de áudio e duração proporcional, com cartões de logo.
  - `prepare.ts`: normalização de fotos (EXIF, enquadramento, foco), cartões e marca d'água, com sharp.
  - `clip.ts`: trecho, rotação, HDR para SDR e ramo de vídeo dos clipes (enquadramento feito no FFmpeg).
  - `filters.ts`, `text.ts`, `filtergraph.ts`: tradução do preset para o filter_complex.
  - `render.ts`: `planRender` (valida, sonda e calcula a linha do tempo, sem renderizar) e `renderVideo` (executa o FFmpeg, com progresso via `-progress pipe:1`). `cli/`: ferramenta de amostras e arquivos de teste.
  - `beatDetect.ts`: detecção de batidas sem dependências (fluxo espectral, andamento por autocorrelação com preferência por ~120 BPM, programação dinâmica de Ellis, confiança, começo do compasso pelos graves); roda também no navegador (o site importa o arquivo direto). `beats.ts`: lê o trecho com o FFmpeg (mono, 11025 Hz) e chama a detecção.
  - `demos.ts`: vídeos de demonstração do editor (as 58 transições e os 3 efeitos do cartão entre itens), com imagens geradas na hora; na API, `demos.ts` guarda no volume (`DATA_DIR/demos/v1`) e gera tudo ao iniciar.
- `apps/api/src`:
  - `app.ts`: rotas Fastify (`/v1/videos`, `/v1/previews`, `/v1/presets`, `/v1/platforms`, `/v1/audio`, `/v1/admin/*`) e o `submit` (valida, planeja, enfileira).
  - `upload.ts` + `sniff.ts`: multipart gravado direto no disco; tipo pelo conteúdo (assinatura), limites por tipo; HEIC recusado com 415.
  - `options.ts`: JSON Schema do campo `options` (mensagens em português). `presets.ts`: biblioteca em memória e `overrides` (lista branca, revalidada pelo schema do preset).
  - `jobs.ts`: fila em processo (um render por vez), recuperação após reinício, limpeza por TTL. `db.ts`: SQLite (`node:sqlite`) em `DATA_DIR`.
  - `keys.ts`: chaves `vea_...` guardadas como sha256 e segredo de webhook `whsec_...` por chave; limite por minuto. `errors.ts`: formato único de erro e mapeamento dos códigos do motor (regra = 422, servidor = 500).
  - `webhook.ts`: aviso em `done`/`failed`, HMAC-SHA256 (`t=..,v1=..`), 3 novas tentativas persistidas no SQLite; só https e destino público.
  - `audio.ts`: catálogo `audio/library.json` (por `libraryId` ou `mood` + `seed`); catálogo inválido impede o servidor de iniciar.
  - `docs.ts`: OpenAPI 3.1 escrito à mão + Swagger UI em `/docs` (público). Toda rota nova precisa entrar aqui: um teste confere.
  - Pré-visualização: `kind = "preview"`, miniatura escolhida por `options.previewQuality` (`540-30` padrão, `378-15`, `270-30`, `270-15`; ver `previewQuality.ts`), `veryfast`, prioridade na fila; sem limite extra além dos do vídeo (30 itens, duração da plataforma). A amostra da aba Estilos continua em 540×960/30 quadros com teto de 9 fotos e 30 s na tela. No Novo vídeo, `PreviewPanel.tsx` reduz fotos JPEG a 1080 px no navegador e tem um seletor de qualidade TEMPORÁRIO (padrão `270-15`) até o dono escolher.
  - `session.ts`: login do site (`SITE_PASSWORD`) → cookie assinado HttpOnly SameSite=Strict, 30 dias; a sessão vale como a "chave" interna `site` (não vale para `/v1/admin/*`; vale para `/v1/previews`, decisão da 3B). O site compilado (`apps/web/dist`) é servido em `/app` com CSP.
- `apps/web/src` (Fase 3A, React + Vite, base `/app/`):
  - `lib.ts`: funções puras testadas (montar o pedido, corte com foco, tempos, validação). A ordem do vídeo é a ordem de `items`.
  - `NewVideo.tsx` (tela principal), `ItemsPanel.tsx` (envio e ordem com dnd-kit), `ItemEditor.tsx` (foco e moldura do corte; trecho do clipe), `MusicPanel.tsx` (wavesurfer com região do trecho), `LogosPanel.tsx`, `JobView.tsx`, `MyVideos.tsx`.
  - `media.ts`: HEIC → JPEG com `heic-to/csp` (LGPL; carregado só quando aparece HEIC, em arquivo separado).
  - `editor/` (Fase 3B): `StyleEditor.tsx` (aba Estilos), `SchemaField.tsx` (campo desenhado a partir do nó do schema: faixas, títulos e valores vêm de lá), `ListEditors.tsx` (filtros e transições), `InstantPreview.tsx` (prévia aproximada com CSS), `schemaUtil.ts` (funções puras testadas: exportar só os blocos diferentes do Limpo, filtros → CSS, simulador de duração conferido contra o motor, ↺). `TimingSimulator.tsx`. Erros de validação chegam por `details.fields` e aparecem junto do campo (contexto `FieldErrors`). Sem Ajv no navegador (a CSP bloqueia código gerado): a validação é `POST /v1/presets/validate`.
- `audio/`: biblioteca de músicas (começa vazia; poucas faixas no repositório, só com licença para uso comercial).
- `presets/`: um JSON por estilo; `limpo.json` é o neutro, base para os demais (`cinema`, `dinamico`, `retro-quente`, `preto-e-branco` e `be-fusegi-cd-short`, do dono, todos com `extends: limpo`). LUTs em `presets/luts/`. Cuidado com grão forte e transições de pontilhado (`dissolve`): multiplicam o tamanho do arquivo.
- `assets/fonts`: fontes DejaVu (licença livre) para o texto renderizar igual em qualquer máquina.
- Hospedagem do site: decidido servir pela própria API na Railway (não na Vercel): upload grande sem limite da Vercel e sem chave no navegador.

## Regras do motor

- Entrada: lista de **itens** (`photo` ou `clip`), logos por papel (`brand`, `partner`), título e áudio.
- Clipes: duração própria (o trecho pedido, nunca esticado); as fotos dividem o resto. Sem fotos, o vídeo dura a soma dos clipes. Som original mudo por padrão; com `keepAudio` entra na mixagem e a música abaixa (`audio.clipDucking`). HDR (PQ/HLG) é convertido com zscale + tonemap mobius. Limites: 10 clipes, trecho mínimo de 1 s, até 4K.
- O preset define **como** a logo aparece; a requisição envia **qual**. Papel pedido e não enviado: o espaço é ignorado, com aviso.
- Linha do tempo (`planTimeline` em `render.ts`): cartão de abertura, itens (com cartões ou efeitos de logo a cada N itens) e cartão de encerramento. Cartões e clipes têm duração fixa; as fotos dividem o resto. Cada passagem tem a sua duração (`passageFrames`): as que tocam um cartão usam a transição própria do cartão (`transitionIn`/`transitionOut`) ou fade com a duração do estilo; o efeito `overlay` é uma passagem longa (fade) com desfoque e logo; o efeito `blurred` usa a passagem comum e exige que o item seguinte dure a janela mais a passagem de saída. `computeTiming` recebe a forma da linha do tempo (`timeline`); sem ela, mantém a regra antiga (passagens iguais).
- Efeitos de logo (`filtergraph.ts`): aplicados sobre o vídeo já montado, em janelas de tempo: cópia desfocada (gblur) com alfa que entra e sai, e a logo (imagem repetida só durante a janela, `setpts` para a posição) com alfa, subida ou aproximação. As marcas d'água ficam fora dessas janelas.
- Ritmo (`timing.sync`): `planRender` analisa o trecho da música e passa a grade de batidas a `computeTiming`, que vai por `syncToBeats`: cada foto termina numa batida (instante em que a seguinte fica inteira na tela); no automático, `planCounts` divide as batidas em compassos, meios compassos ou batidas, com sobras espalhadas e a mais longa até 1,5 vez a mais curta. A última foto termina com a música. Confiança abaixo de `BEAT_CONFIDENCE_MIN` (0,35): divisão igual, com aviso. Pulso: termos somados na expressão de zoom do zoompan. Sincronizado com `cut` "cut" ou "fast", as passagens comuns (tipo null) viram 0 ou 0,15 s depois da análise; `flash` vira três `drawbox` brancos com `enable` em todas as trocas. `audio.guideOnly`: a música entra só no planejamento (duração e batidas), sem `-i` nem mixagem.
- Músicas comerciais: não há "regra dos 30 segundos" (Lei 9.610, art. 29: todo uso depende de autorização). Nunca colocar músicas comerciais em `audio/` nem no repositório; para o dono, a saída é "música só como guia" e adicionar a música ao postar.
- Detecção calibrada com ritmos sintéticos (`packages/engine/test/synthMusic.ts`): 90 a 140 BPM certos, batidas a menos de 7 ms; abaixo de ~80 e acima de ~160 BPM ela pode escolher o dobro ou a metade (ambiguidade comum; no automático não atrapalha).
- Cartão entre itens com `role: "alternate"`: marca, parceiro, marca…; com uma logo só no pedido, usa a que veio.
- `timing.perPhotoIdeal` (opcional, dentro da faixa): o motor não usa; o site sugere a duração sem música (fotos × ideal + cartões, efeitos e clipes, `suggestedDuration`) e a amostra da aba Estilos usa a mesma conta. Sem ele, vale o meio da faixa.
- Tudo é quantizado em quadros; a duração final é exata.
- Fotos demais para a duração: erro `too_many_photos` informando o máximo. Nunca descartar fotos em silêncio.
- Enquadramento `auto`: usa `contain` (fundo desfocado) quando o corte removeria mais que `autoThreshold` da foto; um `focus` informado força o corte.
- `zoom` por item (1 a 4, `MAX_ITEM_ZOOM`): janela de corte menor, centrada no foco; acima de 1 força o corte sempre (inclusive em `fit: contain`). Fotos: escala maior no sharp. Clipes: recorta no tamanho original e depois amplia (evita imagens enormes no FFmpeg).
- Texto respeita a zona segura da plataforma (`safeZone`, margens de anúncios). Marca d'água usa a "Distância da borda" (`edge`): `post` (padrão, `logoZone`: Reels 12%/18%/3%, aproximação para posts comuns), `safe` (a zona do texto) ou `edge` (só a margem extra); posição em `watermarkPosition`. A marca d'água não aparece sobre os cartões.
- Trecho do áudio: `start` + (`end` ou `duration`, mutuamente exclusivos); corte com recodificação; `loop` repete o trecho.
- Erros de regra usam `EngineError` com `code` estável (a API devolve 422 para regras e 500 para falhas do servidor).
- Texto do usuário nunca entra no filtergraph: vai por arquivo (`textfile`).

## Fases

0. Spike: concluída.
1A. Motor base: concluída.
1C. Clipes de vídeo: concluída.
2A. API: concluída (upload, fila, chaves, consulta e download, administração, limpeza por TTL).
2B. API: concluída (webhook, `/v1/previews`, biblioteca de áudio, OpenAPI pública em `/docs`).
3A. Site: concluída (login, criar vídeo, progresso, Meus vídeos; celular).
3A.1. Ajustes do site: concluída: perfil Instagram feed (4:5); estilos Cinema, Dinâmico, Retrô quente e Preto e branco; quadro + e soltar arquivos na posição; área exibida com zoom em fotos e clipes; início e fim da música.
3B. Editor visual de estilos: concluída: aba Estilos; controles pelo schema; prévia aproximada; amostra real por `/v1/previews` (liberada para a sessão do site); validação no servidor; exporta JSON (herda do Limpo). O editor não grava no servidor: o dono manda o JSON e ele entra em `presets/` por PR.
3C. Editor mais claro: concluída: explicação e simulador do tempo; mensagens de erro com nome do campo, conta e solução (`presetErrors.ts`, `details.fields`), junto do campo no editor; filtros explicados no schema e "Ver original"; ↺ por campo e desfazer por grupo.
3D. Logos e cartões: concluída: cartão entre itens com efeitos ("Cartão", "Logo sobre a passagem", "Logo sobre fundo desfocado"), papel "alternar", duração a partir de 0,6 s nos efeitos novos; duas marcas d'água; logo secundária nos cartões; legenda do cartão trocável por vídeo; transição de entrada e de saída próprias em cada cartão; vídeo de cada transição no seletor. "Logo sobre a passagem" conta como transição longa.
3E. Ritmo da música: concluída (3E.1: corte seco, passagem rápida, clarão e música só como guia): `timing.sync` com `every` (auto, 1, 2, 4, 8) e pulso (desligado, compasso, batida); batidas na forma de onda do site; volta à divisão igual sem batida clara. Falta aprovar com músicas reais do dono.
Melhorias de movimento (fase futura, registrada): aceleração suave no começo e no fim do movimento; movimento por foto; transição que acompanha o deslocamento.
★ Presets por nicho (ficou para o final, por decisão do dono): ficha, amostras e aprovação, já com o editor visual.
V1.2 (ideia registrada): modelos de composição em camadas; olho de peixe, dupla exposição, restauração.

## Pendências conhecidas

- O FFmpeg roda sempre com limite explícito de threads (`defaultThreads()` ou `FFMPEG_THREADS`): em container ele enxerga os núcleos do host, e sem limite o codificador falha ao abrir com muitas fotos.
- Otimização de memória adiada por decisão do dono (reduzir o supersample).
- Durações máximas e zonas seguras das plataformas mudam com frequência; revisar `platforms.ts` periodicamente.
- Texto com várias linhas fica alinhado à esquerda dentro do bloco centralizado.
- HDR testado só com clipes sintéticos (PQ e HLG); falta um clipe real de iPhone (HLG com Dolby Vision).
- Fotos HEIC (padrão do iPhone) são recusadas com 415: o sharp pré-compilado não lê HEIC. Avaliar conversão no futuro.
- Fila e limite por minuto ficam em memória: valem para uma instância só (suficiente na V1).
- Arquivos de música no repositório servem para poucas faixas; se a biblioteca crescer, mover para o volume com upload pela administração.
- `heic-to` (conversão de HEIC no navegador) é LGPL-3.0; para uso comercial, manter como arquivo separado e citar a licença (ou trocar a solução).
- O preset Limpo não tem título, legenda nem logos (o site avisa); os outros quatro têm.
- O schema usa anotações próprias para o editor: `x-onlyWhen` (campo só aparece para certos valores de outro campo), `x-preview` (seletor com vídeo de demonstração), `x-labels` (rótulo de um valor) e, em número opcional (`null` = não definido), `x-onValue` (valor ao ligar) e `x-offLabel` (o que vale desligado). O Ajv roda sem modo estrito e as ignora.
- Ao mudar o visual das demonstrações, suba `DEMOS_VERSION` em `apps/api/src/demos.ts` para gerar de novo.
- Títulos e descrições do schema aparecem direto no editor: mantê-los em português e sem termos internos.
- Os estilos genéricos (versão 1) foram aprovados pelo dono pelas amostras em 2026-11-27; ajustes finos podem vir com o editor (3B).
- O servidor registra os arquivos do site ao iniciar: depois de recompilar o site, reinicie a API (em produção o deploy já faz isso).
- A chave criada antes da 2B não tem segredo de webhook: gerar com `POST /v1/admin/keys/:id/webhook-secret`.
- As chaves de teste que passaram pelo chat (token do spike e a `ADMIN_KEY` inicial) devem ser trocadas antes do uso público.

## Comandos

```bash
npm install && npm run assets
npm run sample -- --audio assets/test/tone.wav --start 5 --duration 15
npm test && npm run typecheck
DATA_DIR=./data ADMIN_KEY=uma-chave-longa-qualquer SITE_PASSWORD=uma-senha npm run api   # site em http://localhost:3000/app/
npm run dev -w @video-editor/web   # site com recarga automática (porta 5173)
```
