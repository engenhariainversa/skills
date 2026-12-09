---
name: electron-desktop-release
description: App desktop Electron num monorepo (apps/desktop) pronto para produção - IPC validado com zod e senderFrame, sessão cifrada com safeStorage, protocolo próprio só para arquivos registrados, login pelo navegador com deep link e código de uso único, build Mac/Windows/Linux (dmg, NSIS, deb, AppImage) sem GitHub Releases, assinatura macOS ad-hoc com verificação, release por pasta versionada com SHA256SUMS e symlink latest atômico, auto-update com electron-updater servido pelo próprio servidor, binários nativos fixados por SHA-256 e e2e com Playwright _electron. Use sempre que o usuário falar em "Electron", "app desktop", "app para Mac/Windows/Linux", "electron-builder", "instalador", "dmg", "AppImage", "auto-update", "electron-updater", "assinatura macOS", "app danificado no Mac", "notarização", "deep link", "login pelo navegador no desktop", "release do desktop", "página de download", "IPC seguro", "e2e do Electron" ou "runner macOS".
---

# App desktop Electron: do main seguro à release com auto-update próprio

Destilado de um app Electron em produção num monorepo pnpm + Turborepo: Mac, Windows e Linux saindo de runners próprios, instaladores e feed de atualização servidos pelo próprio servidor, login pelo navegador do sistema.

Troque nos arquivos: `<app>` (slug minúsculo, também o esquema `<app>://`), `<App>` (nome visível), `<APP>_` (prefixo das variáveis de ambiente do main; nos `.ts`/`.cjs` ele já aparece como `APP_`, para compilar), `<dominio>`. Depois: `grep -rn '<app>\|<App>\|<APP>\|<dominio>' apps/desktop scripts .github infra`.

Pré-requisitos: monorepo da skill `monorepo-setup`; proxy nginx + Cloudflare Tunnel da `docker-nginx-cloudflare-proxy`; runners self-hosted da `github-selfhosted-deploy` (um de CI Linux com Docker, um de deploy).

## Arquivos

| Arquivo da skill | Vai para | Papel |
|---|---|---|
| `assets/src/main/window.ts` | `apps/desktop/src/main/` | BrowserWindow travada, `isTrustedUrl` |
| `assets/src/main/ipc-handle.ts` | `src/main/ipc/{handle,schemas}.ts` | wrapper do IPC + um schema zod por canal |
| `assets/src/main/token-store.ts` | `src/main/tokenStore.ts` | sessão com `safeStorage` |
| `assets/src/main/media-protocol.ts` | `src/main/mediaProtocol.ts` | `media://` com allowlist e Range |
| `assets/src/main/deep-link.ts` | `src/main/deepLink.ts` | parse de `<app>://` + ligação no `index.ts` |
| `assets/src/main/auth.ts` | `src/main/auth.ts` | login pelo navegador, troca do código |
| `assets/src/main/updater.ts` | `src/main/updater.ts` | auto-update injetável |
| `assets/electron-builder.config.cjs` | `apps/desktop/` | alvos, nomes, assinatura, feed |
| `assets/build/adhoc-sign.cjs` | `apps/desktop/build/` | assinatura ad-hoc no `afterPack` |
| `assets/server/auth-codes.ts` | web ou API | código de uso único (Prisma) + troca por bearer |
| `assets/server/desktop-return.ts` | web ou API | página final que abre o app |
| `assets/server/desktop-updates.ts` | `apps/web/src/server/` | `/download`, links estáveis, feed (302) |
| `assets/nginx/*` | `infra/desktop-files/` + proxy | nginx de arquivos e o `location` do proxy |
| `assets/workflows/desktop-release.yml` | `.github/workflows/` | build nas três plataformas + publish |
| `assets/e2e/{helpers,fake-api}.ts` | `apps/desktop/e2e/` | Playwright `_electron` + API falsa |
| `assets/bin-manifest.json` | `scripts/bin/manifest.json` | binários de terceiros fixados |
| `scripts/{release,set-version,publish,package-win-linux,verify-mac-signature,setup-mac-runner}.sh` | `scripts/desktop/` | release |
| `scripts/fetch-binaries.sh` | `scripts/bin/fetch.sh` | baixa e confere binários |
| `scripts/verify-binaries.mjs` | `apps/desktop/scripts/` | confere hashes (`--strict` na CI) |

## Passo a passo

### 1. App e main seguro

`apps/desktop` com electron-vite (main, preload e renderer em bundles; o pacote leva só `out/**` e `package.json`). Leia `references/main-process.md`. O essencial:

- janela com `contextIsolation`, `sandbox`, sem `nodeIntegration`; navegação e janelas novas bloqueadas;
- todo `ipcMain.handle` passa por `wrapHandler` (remetente confiável + zod + `Result`);
- só `index.ts` e `window.ts` importam `electron`; o resto recebe dependências e é testado em Node;
- sessão no `safeStorage`; sem chaveiro, só em memória;
- arquivos do disco para o renderer só por `media://` registrado;
- `package.json` com `name: "desktop"` fixo (pasta de dados e chaveiro); o nome visível fica no electron-builder.

### 2. Login pelo navegador

`references/desktop-login.md`. Servidor: tabela `auth_codes`, `createAuthCode`/`consumeAuthCode`, `POST /api/v1/auth/token`, callback do OAuth que reconhece o `state` com `d_` e termina em `desktopReturnPage`. App: `auth.ts` + `deep-link.ts`, com `requestSingleInstanceLock`, `open-url` e `second-instance`. O instalador registra `<app>://` (`protocols`).

### 3. Hospedagem dos arquivos e feed

`references/auto-update.md`:

1. Crie a pasta no servidor (`DESKTOP_FILES_HOST_DIR`, fora do checkout) e defina a mesma variável no repositório (`vars.DESKTOP_FILES_HOST_DIR`).
2. Suba `infra/desktop-files` (nginx `read_only`, pasta `:ro`, rede do proxy) e cole `proxy-location.conf` no server do `<dominio>`; `nginx -t` e reload.
3. Web: monte a pasta `:ro` em `/desktop`, `DESKTOP_FILES_DIR=/desktop`, rotas `/api/desktop/updates/[file]`, `/api/desktop/download/[platform]`, `/api/desktop/done` e a página `/download` com as notas de versão.

### 4. Runners

- Linux de CI (`<app>-ci`) com Docker: empacota Windows e Linux pela imagem `electronuserland/builder:*-wine` (fixe por digest).
- Mac Apple Silicon (`<app>-mac`): `REPO=<org>/<repo> RUNNER_VERSION=… RUNNER_SHA256=… bash scripts/desktop/setup-mac-runner.sh <nome>`. Instala como LaunchAgent do usuário logado (os e2e abrem janelas), sem brew nem sudo: ferramentas de build num venv no `.path` do runner. Deixe o login automático ligado. Idempotente.
- Deploy (`<app>, deploy`): roda o `publish`, o único com acesso à pasta.

### 5. Assinatura

`references/mac-signing.md`. Sem Developer ID: ad-hoc no `afterPack`, `hardenedRuntime` só com certificado, `CSC_IDENTITY_AUTO_DISCOVERY=false` e `verify-mac-signature.sh` nos jobs do Mac. Com certificado: cadastre os secrets da tabela e nada mais muda.

### 6. Binários nativos (se o app roda executáveis de terceiros)

`references/native-binaries.md`: manifesto com SHA-256, cache de vendor, `verify-binaries.mjs --strict` na CI e antes do empacotamento, `extraResources` por plataforma.

### 7. Release

`references/release.md`:

1. Notas da versão em `apps/web/src/content/release-notes.ts`, num PR, antes da tag.
2. `REPO=<org>/<repo> bash scripts/desktop/release.sh 0.2.0`: pré-checagens, tag `desktop-v0.2.0`.
3. O workflow builda Mac e Windows/Linux, confere nomes e assinatura, e o `publish` grava `<pasta>/0.2.0/` e troca `latest`, só com as três plataformas prontas.
4. Confira: `/download` mostra a versão; `curl -sI https://<dominio>/api/desktop/updates/latest-mac.yml` dá 302 para `/desktop/files/0.2.0/…`.

### 8. Testes

- vitest em Node para `src/main/` (IPC, token store, deep link, auth, updater, media) e para o servidor (códigos, `desktop-updates`).
- e2e com Playwright `_electron` contra o build e uma API falsa: `references/e2e.md`.
- CI de PR: e2e no Linux (container, `--ozone-platform=headless`, `--no-sandbox`) e no Mac; empacotamento de Windows/Linux com `--dir`.

## Regras que não se negociam

- Nada de redirect HTTP para `<app>://`: página final que dispara uma vez.
- Código de login: só o hash no banco, TTL curto, consumo numa única `UPDATE … RETURNING`.
- Bearer nunca em disco em claro.
- Versão publicada é imutável; `latest` troca de uma vez e só com as três plataformas.
- Todo artefato procurado por nome tem `artifactName` explícito e é conferido no job que o gera.
- Release do Mac só sai com a conferência de assinatura passando.

## Pitfalls

Antes de depurar, procure a mensagem em `references/pitfalls.md`: `${platform}` no build cruzado, zip com nome padrão, sandbox do Chromium no Ubuntu 24+, "app danificado" no Mac, `net.fetch` com `content-length`, saída travada por `NSAlert`, `window.confirm` no headless, `app.name` e a pasta de dados, `minWidth` no Mac, Shift + roda, worktree sem binários, 401 × 409.
