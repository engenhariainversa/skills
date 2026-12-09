# OTA self-hosted (expo-updates + servidor próprio)

O app recebe atualizações de JS sem passar pela loja, de um servidor seu, compatível com o **protocolo Expo Updates**. Nada de EAS Update. Exemplo open source: **expo-open-ota** (servidor + CLI `eoas`, token em `EOO_TOKEN`); qualquer servidor que implemente o protocolo serve, trocando `OTA_PUBLISH_CMD`.

## Configurar ANTES do 1º build

Um binário que saiu sem URL de update, sem certificado ou com o canal errado nunca recebe OTA. Consertar exige build novo e nova revisão da loja. Por isso `release.mjs` recusa rodar sem a config.

1. Suba o servidor (skill `docker-nginx-cloudflare-proxy` para domínio e TLS) em `https://<ota.dominio>`. A rota de manifest fica **fora** de qualquer Cloudflare Access: o app não passa por login.
2. Crie o app no servidor e anote o id (se o servidor hospeda vários apps).
3. Gere o par de chaves de code signing. A **chave privada fica só no servidor**. O **certificado público** vai para `apps/mobile/certs/ota-certificate.pem`, commitado.
4. `npx expo install expo-updates` no app.
5. No `app.json`:
   ```json
   "extra": { "ota": { "url": "https://<ota.dominio>/manifest", "appId": "<id-do-app-no-servidor>" } }
   ```
6. Copie `scripts/app.config.js` e `scripts/fingerprint.config.js` desta skill para `apps/mobile/`.
7. `package.json` do app: `"start": "DISABLE_CODE_SIGNING=1 expo start --dev-client"` (idem `ios`/`android`). O `expo start` não tem a chave privada para assinar manifests de desenvolvimento.
8. `.gitignore`: `*.pem` bloqueado com exceção `!certs/ota-certificate.pem`.

## Assinatura (code signing)

O servidor assina cada manifest (`rsa-v1_5-sha256`, `keyid: main`). O app confere com o certificado embutido e **recusa** manifest sem assinatura válida. Assim, um servidor invadido ou um DNS sequestrado não empurra JS para os aparelhos. Trocar o certificado é mudança nativa: build novo.

## Canais

- Dois canais fixos: `staging` e `production`, iguais aos perfis de `profiles.mjs`.
- O canal é gravado no binário no build (`OTA_CHANNEL` → header `expo-channel-name`). Trocar o canal de um aparelho é instalar o build do outro perfil.
- No servidor, cada canal aponta para o branch de mesmo nome. O `ota-publish.mjs` publica no branch do canal pedido, **com o env daquele perfil** (URL da API certa) e `EXPO_NO_DOTENV=1`.

## runtimeVersion: política fingerprint

O `runtimeVersion` é um hash do lado nativo (libs com código nativo, plugins, permissões, `app.json`/`app.config.js`). Um update só chega aos builds com o mesmo hash.

- Mudou só JS: o hash fica igual e o update chega a todos os builds daquele runtime.
- Mudou algo nativo: o hash muda. O update novo **não chega** aos builds antigos e também **não os quebra**. Gere build de loja.
- `fingerprint.config.js` tira do hash o `version`/`buildNumber`/`versionCode` (sobem a cada build; senão cada build teria seu runtime) e o `.gitignore`.
- Por que fingerprint e não `appVersion`: com `appVersion`, esquecer de subir a versão numa mudança nativa entrega JS novo a um binário que não tem o módulo, e o app quebra no aparelho. O fingerprint detecta sozinho.
- Ver o runtime de um canal: `OTA_CHANNEL=production node node_modules/expo-updates/bin/cli runtimeversion:resolve --platform ios --workflow managed` (em `apps/mobile`).

## Uma máquina publica

O fingerprint é calculado onde se publica e tem de bater com o do build. Caminhos absolutos, `node_modules` diferentes ou arquivos fora do repo lidos pelo `app.config.js` mudam o hash. Regra: **a mesma máquina que builda é a única que publica**, a partir de um checkout limpo com `pnpm install` feito.

## Publicar

```bash
node scripts/ota-publish.mjs staging -m "corrige o texto do login"
node scripts/ota-publish.mjs production                       # só de commit com tag vX.Y.Z
node scripts/ota-publish.mjs production --rollout-percentage 20
```

O script: exige worktree limpa (cada update = um commit); em `production` exige tag `vX.Y.Z` no HEAD; confere URL e certificado; lê o token (ambiente → Keychain `<slug>-ota-token` → `<credenciais>/ota-token`); recompila os pacotes do workspace; **apaga o cache do Metro** (ele guarda `EXPO_PUBLIC_*` já embutidos); publica iOS e Android.

## Produção sai da tag; hotfix em branch sobre a tag

O que está em produção é sempre uma versão nomeada. A `main` pode ter coisa que ainda não foi para a loja (inclusive mudança nativa).

- Release normal: tag `vX.Y.Z` no commit do build de loja; OTAs de produção daquela versão saem de tags de patch na mesma linha.
- Hotfix: `git switch -c hotfix/<x> vX.Y.Z`, corrija, commite, `git tag vX.Y.(Z+1)`, publique dali. Depois traga o fix para a `main` (cherry-pick ou merge).
- Antes de taguear: `git fetch --tags` e use a próxima versão livre.

## Só JS por OTA

Vai por OTA: telas, regras, textos, estilos, imagens importadas pelo JS. **Não** vai: lib nativa nova, plugin, permissão, entitlement, ícone, splash, nome, `scheme`, certificado de OTA, config plugin (ex.: UIScene). Na dúvida, compare o fingerprint antes e depois.

## Boot

`checkAutomatically: ON_LOAD` com `fallbackToCacheTimeout: 3000`: a cada abertura a frio o app pergunta ao servidor; o update que baixa em até 3 s já abre, o mais lento abre na próxima. `0` deixa a primeira abertura sempre com o JS antigo; valores altos prendem o usuário na splash quando a rede está ruim.

## Rollback

Pelo painel do servidor ou publicando de novo a partir do commit bom (tag anterior). Rollout parcial (`--rollout-percentage`) primeiro em mudanças arriscadas.
