# video-editor-api

Site/API que aplica efeitos em fotos (sem IA, com presets JSON fixos) e gera vídeos curtos com áudio para Instagram, Facebook, TikTok e YouTube Shorts.

**Estado atual: Fase 3E (ritmo da música).** O motor renderiza fotos e clipes com todos os efeitos do catálogo, logos, texto e trecho de áudio. A API recebe os arquivos, enfileira, avisa por webhook e devolve o vídeo, com documentação em `/docs`. O site, em `/app`, cria vídeos pelo navegador (computador ou celular). Na aba Estilos, um editor visual cria e ajusta presets, com prévia rápida, amostra real, explicações em cada controle e simulador de duração.

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `packages/engine` | Motor: presets, regra de duração, montagem do FFmpeg, ferramentas de linha de comando |
| `presets/` | Um arquivo JSON por estilo; LUTs em `presets/luts/` |
| `assets/fonts` | Fontes usadas nos textos |
| `apps/api` | API HTTP (Fastify), fila e banco SQLite |
| `apps/web` | Site (React + Vite), servido pela API em `/app` |
| `audio/` | Biblioteca de músicas (`library.json` + `tracks/`); começa vazia |
| `scripts/` | `testar-api.ps1`: envia uma pasta de fotos para a API a partir do Windows |

## Requisitos

- Node.js 22 ou superior
- **FFmpeg 6.1 ou superior** e ffprobe no `PATH` (ou as variáveis `FFMPEG_PATH` / `FFPROBE_PATH`). Versões anteriores não têm todas as 58 transições; o motor avisa quais faltam.

## Uso

```bash
npm install
npm run assets            # gera imagens e áudios sintéticos de teste em assets/test
npm run sample -- --audio assets/test/tone.wav --start 5 --duration 15
# resultado em out/amostra.mp4, com as medições impressas em JSON
```

Com as suas fotos, música e logo:

```bash
npm run sample -- --photos ./fotos --preset limpo --audio ./musica.mp3 --start 0:32 --end 0:56 --logo-brand ./logo.png
```

Para legendas, ponto de interesse por foto, título e duas logos, use um arquivo de pedido:

```json
{
  "preset": "limpo",
  "platform": "instagram_reels",
  "title": "Título do vídeo",
  "items": [
    { "file": "fotos/01.jpg", "caption": "Legenda da primeira foto" },
    { "file": "fotos/02.jpg", "focus": { "x": 0.3, "y": 0.5 } },
    { "type": "clip", "file": "videos/luta.mp4", "start": 2, "end": 6.5, "keepAudio": true, "volume": 0.8 }
  ],
  "audio": { "file": "musica.mp3", "start": 32, "end": 56 },
  "logos": [
    { "role": "brand", "file": "logo.png" },
    { "role": "partner", "file": "parceiro.png" }
  ]
}
```

```bash
npm run sample -- --request pedido.json
```

### Clipes de vídeo

- Entram com `"type": "clip"` (ou pela extensão `.mp4`, `.mov`, `.m4v`, `.webm`, `.mkv`).
- Trecho opcional: `start` e `end`, ou `start` e `duration` (segundos ou `"mm:ss"`). Sem trecho, o clipe inteiro.
- O clipe mantém a própria duração; as fotos dividem o tempo que sobra. Sem fotos, o vídeo dura a soma dos clipes.
- Som original: mudo por padrão. Com `keepAudio: true` ele é misturado à música, e a música abaixa enquanto ele toca (`audio.clipDucking` do preset).
- Enquadramento, ponto de interesse, filtros de cor e legendas valem como nas fotos. O zoom lento é só das fotos.
- Rotação gravada pelo celular é respeitada; vídeos HDR (PQ ou HLG) são convertidos para cores normais.
- Limites: até 10 clipes por vídeo, trecho mínimo de 1 s, resolução até 4K.

`npm run sample -- --help` lista todas as opções. `npm test` roda os testes.

## Presets

Cada estilo é um JSON em `presets/`, validado pelo schema em `packages/engine/src/schema.ts` (o mesmo que vai alimentar o editor visual). Um preset pode herdar de outro com `"extends": "limpo"` e sobrescrever só o que muda; `null` desliga um bloco herdado.

Estilos disponíveis:

| Estilo | Visual | Título, legenda e logos |
|---|---|---|
| `limpo` | Neutro: cores quase originais, zoom suave, fade | Não usa |
| `cinema` | LUT azul e laranja, barras de cinema, vinheta, grão; fade e fade pelo preto | Título, legenda; marca d'água e abertura (marca), encerramento "Apoio" (parceiro) |
| `dinamico` | Nitidez, clareza e cores vivas; deslocamento lateral; transições variadas e rápidas | Título, legenda; marca d'água (marca), encerramento "Apoio" (parceiro) |
| `retro-quente` | Tons quentes e desbotados, vinheta, grão; fade lento | Título, legenda; marca d'água (marca), encerramento "Apoio" (parceiro) |
| `preto-e-branco` | P&B com contraste, vinheta e grão fino; fade pelo preto | Título, legenda; marca d'água (marca), encerramento "Apoio" (parceiro) |
| `be-fusegi-cd-short` | Short de uma foto: nitidez, clareza e cor; aproximação lenta (Ken Burns); passagem pontilhada | Título, legenda; marca d'água no canto inferior direito, na borda (marca), encerramento "Apoio" (parceiro) |

Tempo ideal por foto: Limpo 3 s, Cinema 3,5 s, Dinâmico 2 s, Retrô quente 3 s, Preto e branco 3,5 s, Be_FUSEGI_CD_Short 10 s (mínimo 10 s por foto).

Marca d'água, **Distância da borda**: *Post comum* (padrão; em Reels, 12% no topo, 18% embaixo e 3% nas laterais, fora da legenda), *Segura* (margens de anúncios da Meta: 14%, 35% e 6%) ou *Na borda* (só a margem extra, para vídeos que não vão para Reels, TikTok ou Shorts). Em vídeo vertical, evite o canto inferior direito: os botões da rede ficam ali. A prévia rápida desenha a área das logos em tracejado.

Os presets por nicho virão depois, criados com a ficha de nicho.

| Bloco | O que define |
|---|---|
| `photo` | Enquadramento (`cover`, `contain`, `auto`), fundo do `contain` e a lista de filtros: `color`, `curves`, `grayscale`, `sepia`, `lut`, `vignette`, `grain`, `blur`, `sharpen`, `clarity`. Vale também para os clipes |
| `motion` | Zoom lento (Ken Burns) e deslocamento |
| `transition` | `type` (uma) ou `types` (lista) entre as 58 do FFmpeg, com `order` `cycle` (rodízio) ou `random` (sorteio com `seed` fixa) |
| `timing` | Tempo mínimo e máximo de cada foto; `sync`: fotos trocando na batida da música |
| `audio` | Fades, volume e volume da música durante clipes com som (`clipDucking`) |
| `letterbox` | Barras de cinema |
| `text` | Estilo do título e das legendas |
| `branding` | Onde cada logo aparece: `watermark` e `watermark2` (uma em cada canto), `intro`, `outro`, `between` |

Ritmo da música (`timing.sync`):

- As batidas são encontradas no trecho escolhido por análise de sinal (sem IA): ataques do som, andamento e posição de cada batida. A foto nova fica inteira na tela exatamente na batida (a transição termina nela).
- `every`: `"auto"` (padrão) divide as batidas disponíveis entre as fotos, em compassos (4), meios compassos (2) ou batidas, sem deixar uma foto muito mais longa que outra; `"1"`, `"2"`, `"4"` ou `"8"` fixam o número de batidas de cada foto (o vídeo pode acabar antes da música, com aviso).
- `cut`: passagem entre fotos na batida: `"cut"` (padrão, corte seco no quadro da batida), `"fast"` (a transição do estilo em 0,15 s) ou `"style"` (as transições normais). `flash: true` acrescenta um clarão branco de 3 quadros em cada troca. Cartões e efeitos de logo mantêm as transições deles.
- `pulse`: `"off"`, `"bar"` (no começo de cada compasso) ou `"beat"` (em toda batida): um pequeno zoom que sobe e volta (`pulseStrength`, padrão 0,04).
- Clipes e cartões mantêm a duração deles; a foto seguinte volta a trocar na batida.
- **Música só como guia** (`audio.guideOnly: true`, ou a caixa no site): a música define a duração e as batidas, mas o vídeo sai sem som. Serve para músicas comerciais: não existe "regra dos 30 segundos"; o uso em vídeo exige autorização. Nesse caso, adicione a música ao postar pela própria rede social, no mesmo trecho.
- Sem música, ou em música sem batida clara (confiança abaixo de 0,35), as fotos são divididas igualmente e o pedido traz um aviso. O estado do pedido informa `rhythm` (`synced`, `bpm`, `confidence`, `beatsPerPhoto`).

Logos (`branding`):

- **Marcas d'água:** `watermark` e `watermark2`, cada uma com a sua logo, canto, tamanho e opacidade. Não aparecem sobre os cartões nem durante os efeitos de logo.
- **Cartões de abertura e encerramento:** logo, cor de fundo, texto (`caption`) e, opcionalmente, a outra logo em miniatura abaixo (`secondary`); o texto fica entre as duas. A abertura pode ter transição de saída própria (`transitionOut`) e o encerramento, de entrada (`transitionIn`), com qualquer uma das 58 transições. Sem elas: fade com a duração das transições do estilo.
- **Entre itens** (`between`, a cada `every` itens), com `role` `brand`, `partner` ou `alternate` (marca, parceiro, marca…) e três efeitos:
  - `card`: cartão com fundo de cor, com transições de entrada e saída próprias;
  - `overlay`: **logo sobre a passagem**, sem fundo: as duas fotos se misturam com desfoque e a logo por cima, em movimento (`rise`, `zoom` ou `none`); a passagem dura `duration` (a partir de 0,6 s);
  - `blurred`: **logo sobre fundo desfocado**: a foto seguinte entra desfocada com a logo por cima e fica nítida no fim da janela (`duration`).
- Um cartão precisa durar a transição de entrada mais a de saída, mais 0,3 s com a logo parada; a mensagem de erro mostra a conta.
- O texto dos cartões pode ser trocado em cada vídeo com `cardCaptions` (`{"outro": "Patrocínio"}`; `""` tira o texto).

Exemplos completos em `packages/engine/test/fixtures/`.

## Site (`/app`)

Servido pela própria API, no mesmo endereço: `https://SEU-DOMINIO/app/` (a raiz `/` leva para lá). Entra-se com a senha `SITE_PASSWORD`; a sessão dura 30 dias, num cookie que o JavaScript da página não lê. O navegador nunca recebe chave de API.

Tela **Novo vídeo**:

- Fotos e clipes: escolher ou arrastar arquivos; **a ordem da lista é a ordem do vídeo** (arrastar para reordenar; no celular, segurar um instante antes; ou usar as setas).
- Para incluir mais itens: o quadro **+** no fim da lista, ou arrastar arquivos do computador **para o ponto da lista onde devem entrar** (uma barra laranja mostra a posição).
- Tocar num item: **área exibida** da foto ou do clipe (tocar para centralizar a moldura e **aproximar** de 100% a 400%); no clipe, também início e fim assistindo e o som original. Legenda por item.
- Música: arquivo próprio ou da biblioteca, com o **trecho escolhido na forma de onda** (com um estilo que sincroniza com a música, as **batidas aparecem marcadas** e o BPM é mostrado) (arrastar a faixa laranja; ouvir antes) e o **início e o fim** da música: padrão do estilo, corte seco ou suave (0,5 a 3 s).
- Plataformas: Reels do Instagram e do Facebook, TikTok e Shorts em 1080×1920; feed do Instagram e do Facebook em 1080×1350 (4:5).
- Logos de marca e parceiro; a tela avisa se o estilo escolhido não usa a logo, a legenda ou o título. **Textos dos cartões** (ex.: "Apoio", "Patrocínio") podem ser trocados só para aquele vídeo.
- Envio com progresso, acompanhamento da geração, player e download.
- Fotos HEIC do iPhone: no próprio iPhone o Safari já entrega JPEG; HEIC arrastado no computador é convertido no navegador (a biblioteca de conversão, LGPL, só é baixada quando aparece um HEIC).

Tela **Meus vídeos**: os vídeos das últimas 24 h, com assistir, baixar e apagar.

Tela **Estilos** (editor de presets, só no computador):

- Abrir um estilo existente, duplicar, começar um novo a partir do Limpo ou importar um JSON.
- Controles gerados a partir do schema dos presets (mesmas faixas do motor): enquadramento, filtros (adicionar, reordenar, remover), movimento, transições, ritmo, barras de cinema, música, título e legendas, logos.
- **Prévia rápida** no navegador, com as suas fotos de exemplo: cor, P&B, sépia, desfoque, temperatura, vinheta, grão, barras, movimento, textos, marca d'água e cartões. É aproximada; LUT, curvas, nitidez, clareza e o desenho de cada transição só aparecem na amostra real.
- **Amostra real**: vídeo em metade da resolução (cada foto fica o tempo ideal do estilo, mais cartões e efeitos; até 9 fotos e 30 s na tela), gerado pelo motor com o estilo em edição (fotos, logos e música de exemplo).
- Cada filtro e ajuste tem uma explicação com exemplo de uso. Na prévia, **Segure para ver o original** mostra as fotos sem filtros, para comparar.
- **↺** ao lado de um campo alterado volta ao valor de quando o estilo foi aberto (duplo clique no slider faz o mesmo); cada grupo tem **Desfazer as alterações deste grupo**.
- **Ritmo**: o estilo não define a duração do vídeo; ela vem do trecho da música (ou da duração informada, sem música). O estilo define quanto tempo cada foto pode ficar na tela e, opcionalmente, o **tempo ideal por foto**: sem música, o site sugere a duração a partir dele (fotos × tempo ideal, mais cartões, efeitos e clipes); digitar outra duração desliga a sugestão, e "Usar a sugerida" volta. Sem tempo ideal, vale o meio da faixa. O **simulador de duração** mostra, com a regra do motor, a faixa de duração para N fotos e o que acontece num trecho de X segundos.
- **Transições e efeitos com demonstração:** ao escolher uma transição (na lista ou nos cartões) ou um efeito do cartão entre itens, um vídeo curto em loop mostra como ela fica. Os campos que não valem para o efeito escolhido ficam escondidos.
- O estilo é conferido no servidor a cada mudança; um problema aparece junto do campo, com o nome do campo, a conta e como resolver. **Exportar** baixa o JSON, que herda do Limpo e traz só o que mudou. O editor não grava no servidor: para o estilo aparecer no site, o arquivo entra em `presets/` por pull request.

Desenvolvimento: `npm run api` (porta 3000) e, em outro terminal, `npm run dev -w @video-editor/web` (o Vite repassa `/v1` para a API).

## API

```bash
npm run build
DATA_DIR=./data ADMIN_KEY=uma-chave-longa-qualquer npm run api   # porta 3000
```

### Autenticação

- Clientes: `Authorization: Bearer vea_...` (ou `X-API-Key`). O servidor guarda só o hash da chave.
- Administração: `X-Admin-Key: <ADMIN_KEY>`. Nas rotas GET de administração também vale `?key=` (para conferir pelo navegador; dá para desligar com `ADMIN_QUERY_KEY=false`). A chave nunca aparece nos logs.

### Rotas

| Rota | O que faz |
|---|---|
| `POST /v1/videos` | Cria um vídeo (multipart: campo `options` em JSON + arquivos). Responde `202` com o `id` |
| `GET /v1/videos/:id` | Estado (`queued`, `processing`, `done`, `failed`, `expired`), progresso em %, posição na fila, avisos, erro |
| `GET /v1/videos/:id/download` | Baixa o MP4 (aceita `Range`). Depois do prazo: `410` |
| `DELETE /v1/videos/:id` | Cancela (na fila) ou apaga (pronto). Durante o render: `409` |
| `GET /v1/presets`, `/v1/presets/:id`, `/v1/presets/schema` | Presets disponíveis e o JSON Schema |
| `GET /v1/platforms` | Perfis de plataforma (tamanho, duração máxima, zona segura do texto e zona das logos em posts comuns) |
| `GET /v1/audio` | Biblioteca de músicas e climas disponíveis |
| `GET /health`, `/docs`, `/openapi.json` | Públicos: healthcheck e documentação |
| `GET /v1/videos` | Vídeos recentes da chave (últimas 24 h) |
| `GET /v1/audio/:id/file` | Arquivo de uma música da biblioteca |
| `GET/POST/DELETE /v1/session` | Login do site (senha → cookie de sessão) |
| `POST /v1/previews` | (admin ou sessão do site) Pré-visualização em miniatura (`previewQuality`), passa na frente da fila |
| `GET /v1/previews/:id`, `/v1/previews/:id/download` | Estado e vídeo da pré-visualização |
| `GET /v1/presets/luts` | Arquivos LUT disponíveis |
| `POST /v1/presets/validate` | Confere um preset inteiro (com `extends`) e devolve o resolvido ou o motivo |
| `GET /v1/presets/demos/:name` | Vídeo curto de demonstração de uma transição (`circleopen`...) ou de um efeito (`efeito-card`, `efeito-overlay`, `efeito-blurred`) |
| `POST /v1/admin/keys` `{"name": "..."}` | Cria uma chave de cliente e o segredo do webhook (mostrados uma única vez) |
| `POST /v1/admin/keys/:id/webhook-secret` | Gera ou troca o segredo do webhook de uma chave |
| `GET /v1/admin/keys`, `DELETE /v1/admin/keys/:id` | Lista e revoga chaves |
| `GET /v1/admin/info` | FFmpeg, filtros, CPUs, memória, disco, fila, demonstrações geradas |
| `GET /v1/admin/selftest?photos=8&clips=2&duration=20` | Gera um vídeo com os arquivos de teste, sem upload |
| `GET /v1/admin/jobs/:id`, `/v1/admin/jobs/:id/download` | Qualquer pedido, com as medições do render |

### Exemplo

```bash
curl -X POST https://SEU-DOMINIO/v1/videos -H "Authorization: Bearer vea_..." \
  -F 'options={"preset":"limpo","platform":"instagram_reels",
       "items":[{"file":"f1","caption":"Largada"},{"file":"c1","duration":4,"keepAudio":true},{"file":"f2"}],
       "audio":{"file":"musica","start":"0:32","duration":20},
       "logos":[{"role":"brand","file":"logo"}],
       "overrides":{"transition":{"types":["fade","wipeleft"],"order":"random","seed":7}}}' \
  -F f1=@foto1.jpg -F f2=@foto2.jpg -F c1=@clipe.mp4 -F musica=@musica.mp3 -F logo=@logo.png
```

- Os arquivos são citados em `options` pelo **nome do campo**. O tipo é identificado pelo conteúdo: imagem vira foto, vídeo vira clipe (`type` é opcional).
- `zoom` (por item, de 1 a 4): aproxima o enquadramento, centrado em `focus`. Acima de 1 sempre corta a imagem, mesmo em estilos que mostram a foto inteira.
- **Ordem:** o vídeo segue a ordem da lista `items`. O nome dos arquivos e a ordem dos campos no multipart não influem; para mudar a ordem, mude a posição na lista.
- **Logos** vão em `logos`, não em `items`. Uma logo colocada em `items` aparece como uma foto comum.
- Sem `audio`, use `"timing":{"mode":"fixed","total":15}`.
- `overrides` aceita só: `transition` (`type`/`types`, `order`, `seed`, `duration`), `audio` (`volume`, `fadeIn`, `fadeOut`, `clipDucking`) e `photo.fit`. As faixas são as do schema do preset.
- Limites: foto 15 MB, clipe 200 MB, áudio 20 MB, logo 5 MB, pedido 500 MB, até 30 itens (10 clipes). Fila de até 20 pedidos; um render por vez.
- Fotos HEIC (padrão do iPhone) ainda não são aceitas: erro `415` pedindo JPEG ou PNG.
- Erros têm sempre o formato `{"error": {"code", "message", "details"}}`. Estilo inválido (`invalid_preset`) traz em `details.fields` um item por problema: `path` (caminho JSON), `field` (nome do campo no editor) e `message`. Regras do motor (fotos demais, trecho fora do áudio...) voltam como `422` **na hora**, antes de entrar na fila.
- O vídeo fica disponível por 24 h; as entradas são apagadas assim que o render termina.
- Música da biblioteca no lugar do arquivo: `"audio": {"libraryId": "piano-01"}` ou `"audio": {"mood": "calmo", "seed": 7}`. Sem `seed`, o servidor sorteia e devolve a semente em `audioTrack`, para repetir a escolha.

### Webhook

Com `"callbackUrl": "https://..."`, o servidor faz um POST quando o vídeo fica pronto (`video.done`) ou falha (`video.failed`). Sem resposta 2xx, tenta de novo após 10 s, 1 min e 5 min. O estado aparece em `webhook` na consulta do vídeo.

Para conferir que o aviso veio do servidor, use o segredo `whsec_...` da chave:

```js
// X-Webhook-Signature: t=<unix>,v1=<hex>
const [, t, v1] = /t=(\d+),v1=([0-9a-f]+)/.exec(req.headers["x-webhook-signature"]);
const esperado = crypto.createHmac("sha256", SEGREDO).update(`${t}.${corpoBruto}`).digest("hex");
const valido = crypto.timingSafeEqual(Buffer.from(v1, "hex"), Buffer.from(esperado, "hex"))
  && Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

O endereço precisa ser `https://` e público (endereços internos são recusados).

### Pré-visualização (editor)

`POST /v1/previews`, com a chave de administrador, aceita o mesmo multipart dos vídeos. O `preset` pode ser um id ou o preset inteiro, como o editor exporta (inclusive com `extends`). O tamanho vem de `previewQuality` (`540-30` padrão = metade da plataforma a 30 quadros/s; `378-15`, `270-30` e `270-15` são menores), encode rápido, sem limite além dos do vídeo, e é consultado em `/v1/admin/jobs/:id`.

Do Windows, `scripts/testar-api.ps1` envia uma pasta inteira e baixa o resultado. O script monta `items` com **todas as imagens e vídeos da pasta, em ordem alfabética do nome**. Para controlar a ordem, numere os arquivos com dois dígitos (`01-chegada.jpg`, `02-aquecimento.jpg`...; sem o zero, `10` viria antes de `2`). Deixe a logo fora da pasta e passe com `-Logo`; dentro da pasta ela entraria como foto.

```powershell
.\scripts\testar-api.ps1 -Url https://SEU-DOMINIO -Chave vea_... -Pasta C:\fotos -Audio C:\musica.mp3 -Inicio 30 -Duracao 20 -Logo C:\logo.png
.\scripts\testar-api.ps1 -Url https://SEU-DOMINIO -Chave vea_... -Pasta C:\fotos -Clima calmo -Duracao 20
```

### Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `DATA_DIR` | `/data` no Docker | Banco, fila e vídeos. Na Railway, o volume persistente |
| `ADMIN_KEY` | (nenhuma) | Liga as rotas de administração (mínimo 16 caracteres) |
| `SITE_PASSWORD` | (nenhuma) | Senha do site em `/app` (mínimo 8 caracteres). Sem ela, o site mostra que o acesso está desativado. Trocar a senha encerra as sessões abertas |
| `RAILWAY_RUN_UID` | | `0` na Railway, porque o volume é montado como root |
| `VIDEO_TTL_HOURS` | 24 | Prazo do vídeo pronto |
| `QUEUE_MAX` | 20 | Pedidos aguardando |
| `RATE_LIMIT_PER_MINUTE` / `CREATE_LIMIT_PER_MINUTE` | 300 / 10 | Por chave |
| `LIMIT_PHOTO_MB`, `LIMIT_CLIP_MB`, `LIMIT_AUDIO_MB`, `LIMIT_LOGO_MB`, `LIMIT_TOTAL_MB` | 15, 200, 20, 5, 500 | Tamanhos de upload |
| `MIN_FREE_MB` | 1024 | Abaixo disso, novos pedidos recebem `503` |
| `FFMPEG_THREADS` | núcleos disponíveis (máx. 8) | Limite de threads do FFmpeg |
| `PUBLIC_URL` | (host da requisição) | Base dos links devolvidos |
| `PREVIEW_QUEUE_MAX` | 3 | Pré-visualizações aguardando |
| `WEBHOOK_TIMEOUT_MS` | 10000 | Tempo máximo de cada tentativa do webhook |
| `SELFTEST_WARMUP` | true | Gera os arquivos do autoteste ao iniciar (em segundo plano) |

## Deploy na Railway

1. Volume persistente montado em `/data`.
2. Variáveis: `DATA_DIR=/data`, `RAILWAY_RUN_UID=0`, `ADMIN_KEY` e, para o site, `SITE_PASSWORD`.
3. Conferir: `https://SEU-DOMINIO/v1/admin/info?key=ADMIN_KEY` (`dataDirWritable: true`) e `.../v1/admin/selftest?key=ADMIN_KEY`.
4. Criar a chave de cliente (no Windows, `curl.exe`):

   ```powershell
   curl.exe -X POST https://SEU-DOMINIO/v1/admin/keys -H "X-Admin-Key: ADMIN_KEY" -H "Content-Type: application/json" -d '{\"name\":\"gustavo\"}'
   ```

## Documento de projeto

Arquitetura, contrato da API, formato dos presets e fases estão no documento de projeto mantido no Project "Site/API Vídeo Editor" do Claude. O resumo para quem for mexer no código está em `CLAUDE.md`.
