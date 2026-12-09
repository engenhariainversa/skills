# Processo main: segurança e testabilidade

O main tem acesso total à máquina. O renderer é uma página web. Tudo que atravessa entre eles é entrada não confiável.

## Estrutura

```
apps/desktop/
├── electron.vite.config.ts      main, preload e renderer em bundles (nada de node_modules no app)
├── electron-builder.config.cjs
├── build/                       ícones, entitlements, adhoc-sign.cjs
├── resources/bin/<plat>-<arch>/ binários nativos (fora do git)
├── src/
│   ├── main/
│   │   ├── index.ts             o ÚNICO arquivo que importa "electron" de verdade
│   │   ├── window.ts            BrowserWindow travada + isTrustedUrl
│   │   ├── ipc/handle.ts        wrapHandler
│   │   ├── ipc/schemas.ts       um schema zod por canal
│   │   ├── auth.ts, deepLink.ts, tokenStore.ts, updater.ts, mediaProtocol.ts
│   │   └── __tests__/           vitest em Node, sem Electron
│   ├── preload/index.ts         contextBridge, só ipcRenderer.invoke/on
│   ├── renderer/                React
│   └── shared/ipc.ts            CHANNELS, EVENTS, tipos de Result e das views
└── e2e/                         Playwright _electron
```

## Janela (`assets/src/main/window.ts`)

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- `will-navigate`: bloqueia tudo que não é o próprio renderer. `setWindowOpenHandler`: `https:` e `mailto:` vão para `shell.openExternal`, o resto é negado. `will-attach-webview`: negado.
- `isTrustedUrl` compara caminhos para `file://` (no Windows o Chromium muda a caixa do drive) e origem para o dev server.
- CSP no `index.html` do renderer. Recurso local novo (`blob:`, `media:`) entra na diretiva certa; falta de `img-src blob:` aparece só como "imagem não decodifica", sem erro de rede.

## IPC (`assets/src/main/ipc-handle.ts`)

- Um schema zod por canal, em `ipc/schemas.ts`. `z.strictObject` para campo extra ser erro. Limites de tamanho em tudo (`max`).
- `wrapHandler(channel, handler, isTrustedSender)`:
  1. sem `senderFrame` ou fora de `isTrustedUrl` → `{ ok: false, error: "remetente não autorizado" }`;
  2. payload inválido → `{ ok: false, error: "payload inválido em <canal>" }`;
  3. exceção do handler vira `{ ok: false, error: message }`.
- O renderer recebe sempre `Result<T>`. Exceção atravessando o IPC chega como texto genérico ("Error invoking remote method"), sem a mensagem útil.
- O preload expõe uma API tipada por domínio (`window.<app>.auth.login()`), nunca o `ipcRenderer` cru.
- Canal que abre URL externa aceita só `https:` no schema.

## Sessão (`assets/src/main/token-store.ts`)

- Bearer + usuário cifrados com `safeStorage` em `<userData>/session.bin`, gravados com `writeFile(tmp)` + `rename`, modo `0600`.
- `isEncryptionAvailable()` falso (Linux sem chaveiro, Electron headless) → sessão só em memória. O bearer nunca vai para o disco em claro; a pessoa loga de novo ao reabrir.
- Falha ao decifrar = deslogado, não erro fatal.
- O mesmo padrão serve para qualquer segredo local (chave de API de terceiro): um arquivo `.bin` por segredo.

## Protocolo próprio (`assets/src/main/media-protocol.ts`)

- O renderer nunca recebe caminho do disco. O main registra o arquivo e devolve `media://file/<id>` (id = sha256 do caminho).
- `registerDir` libera só os filhos diretos de uma pasta; nome com `..`, oculto ou `\` é recusado.
- Range: `bytes=a-b`, `a-`, `-n`; inválido → 416 com `Content-Range: bytes */<size>`. Sem Range o `<video>` não busca.
- `protocol.registerSchemesAsPrivileged` no topo do `index.ts` (antes do `ready`); `protocol.handle` depois.

## Electron injetado

Os módulos de `src/main/` (menos `index.ts` e `window.ts`) não importam `electron`. Recebem o que precisam por parâmetro: `safeStorage`, `openExternal`, `fetch`, o `autoUpdater`, um `log`. O `index.ts` liga o real; o teste liga um falso. Assim o vitest roda em Node puro, rápido e na CI Linux.

Detalhes que valem a ligação tardia:

- `openExternal: (url) => shell.openExternal(url)` e não `shell.openExternal` direto: o e2e troca `shell.openExternal` depois do boot e o main precisa ler na hora da chamada.
- `fetch` do main é o `net.fetch` do Electron (proxy do sistema, certificados do SO, cancelamento sem quebrar a saída no Mac). Nunca mande `content-length`, `host` ou `connection` nele.

## Variáveis de ambiente do main

| Variável | Para quê |
|---|---|
| `<APP>_API_URL` | apontar para dev local ou staging (padrão: `https://<dominio>`) |
| `<APP>_USER_DATA` | `app.setPath("userData", …)` antes do `ready`; e2e usa pasta temporária |
| `<APP>_DISABLE_UPDATES=1` | desliga o auto-update (e2e) |
| `<APP>_REGISTER_PROTOCOL=1` | registra `<app>://` no app de dev (mexe no sistema) |
| `<APP>_*_FAKE=1` | serviço externo roteirizado com os handlers reais (IA, transcrição…) |

## Identidade do app

`app.name` vem do `name`/`productName` do `package.json` dentro do asar, não do `productName` do electron-builder. Esse nome define a pasta de dados e, no macOS, o item do chaveiro do `safeStorage`. Nome visível só no `electron-builder.config.cjs`; o `package.json` fica com `name: "desktop"` para sempre. Um teste unitário que lê o `package.json` e falha se o nome mudar evita a surpresa. Renomear exige migração da pasta e do chaveiro.

Uma instância só: `app.requestSingleInstanceLock()`; a segunda instância foca a primeira e entrega o deep link (`second-instance`).
