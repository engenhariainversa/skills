# Ficha da loja versionada + sync por API

Os textos, URLs e imagens das duas lojas vivem no repositório e são aplicados por API. A ficha muda por PR, com revisão, e nunca diverge do que o app faz.

## Layout

```
apps/mobile/store/
  listing.json              URLs (privacidade, suporte, marketing), e-mail, copyright, bundle id/pacote,
                            mapa das capturas por tamanho, pasta dos assets (gerados pela skill store-assets)
  pt-BR/name.txt            nome (Apple e Play, até 30)
  pt-BR/subtitle.txt        subtítulo da Apple (até 30)
  pt-BR/keywords.txt        Apple, até 100 BYTES, vírgula sem espaço, sem repetir nome/subtítulo
  pt-BR/promotional_text.txt  Apple, até 170 (muda sem nova versão)
  pt-BR/description.txt     Apple e Play (até 4000)
  pt-BR/short_description.txt Play (até 80)
  pt-BR/release_notes.txt   novidades (a Apple recusa na 1ª versão; o script pula)
  pt-BR/review_notes.txt    notas para o revisor
  privacy/data-safety.json  respostas da Segurança dos dados da Play (referência para o console)
```

Modelo em `assets/store/` desta skill. O `store-sync` recusa rodar com placeholder `<...>` no `listing.json` ou texto acima do limite.

## store-sync

```bash
node scripts/store-sync/index.mjs --platform ios --dry-run      # lê a loja e mostra o diff
node scripts/store-sync/index.mjs --platform ios                # aplica só o que mudou
node scripts/store-sync/index.mjs --platform android --dry-run  # sem conta de serviço: plano contra loja vazia
```

Rodar duas vezes seguidas termina em "Nada a mudar". Senha da conta demo aparece como `•••`.

**iOS** (App Store Connect API, JWT ES256 da mesma API key do release): nome, subtítulo e URL de privacidade; na versão **em preparação**: copyright, descrição, palavras-chave, texto promocional, URLs, novidades (a partir da 2ª versão), dados do revisor e capturas 6,9" (`APP_IPHONE_67`) e 6,5" (`APP_IPHONE_65`), comparadas por MD5. Nunca muda o número da versão, não escolhe build, não cria submissão.

**Android** (Android Publisher v3, conta de serviço): tudo numa *edit* (detalhes de contato, ficha, capturas de telefone, feature graphic, ícone 512, comparados por SHA-256) e commit com `changesNotSentForReview=true`: fica no console esperando você enviar. Novidades da Play vão com o release da trilha, não com a ficha.

**Nunca envia para revisão.** Quem envia é a pessoa, no console.

## O que NÃO tem API (fica num `docs/store.md` do projeto, com as respostas prontas)

- **Apple, Privacidade do app** (os "nutrition labels"): tipos de dado, uso, ligado à identidade, rastreamento. Preencha a partir de um inventário dos dados que o app coleta (tela, finalidade, obrigatório).
- **Apple, preço e disponibilidade; criação da versão** (o número da versão na ficha = `expo.version` do build; senão o build não anexa).
- **Play, Conteúdo do app**: política de privacidade, acesso ao app (instruções de login para o revisor), anúncios, classificação IARC, público-alvo, declarações (saúde, finanças, governo, notícias). A Segurança dos dados aceita CSV pelo console (exporte o modelo do próprio console).
- **Play, 1º AAB**: a API só edita a ficha de app que já tem um pacote enviado, e o nome do pacote fica preso a esse envio. O primeiro `.aab` vai **à mão** numa trilha de teste interno.

## Inventário de dados

Antes de preencher privacidade (Apple) e segurança dos dados (Play), levante no código o que o **app** coleta: dado, tela/serviço, para quê, ligado à conta, obrigatório. Inclua o que o OTA envia (id aleatório da instalação, sistema, versões) e terceiros (login social, push, analytics). Ao incluir um dado novo no app, atualize a política de privacidade, o `data-safety.json` e as respostas da Apple no mesmo PR.

## Versões

- `expo.version` (versão de marketing) e `ios.buildNumber` / `android.versionCode` sobem **à mão**, crescentes. `release.mjs` falha se faltarem.
- A versão da ficha da App Store é igual ao `expo.version` do build que vai nela.
- Build queimado (enviado com erro): não reaproveite o número; suba o `buildNumber`/`versionCode` e gere outro. A loja recusa número repetido e o Android recusa `versionCode` menor.
