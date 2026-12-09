# e2e do Electron com Playwright e API falsa

Modelos: `assets/e2e/helpers.ts` e `assets/e2e/fake-api.ts`.

## Base

- `_electron.launch({ args: [...flags, appDir], env })` contra o **build** (`pnpm --filter desktop build` antes; `ELECTRON_RENDERER_URL=""` para não usar o dev server).
- `playwright.config.ts`: `workers: 1` (um Electron por vez), `timeout: 180_000`, `retries: 1` só na CI, `trace: "retain-on-failure"`.
- Cada teste com `userData` em pasta temporária (`<APP>_USER_DATA` → `app.setPath` antes do `ready`).
- Janela em 1440×900 depois de abrir (`BrowserWindow.setSize`): a headless nasce pequena e o layout vira o de tela estreita. Não peça largura abaixo do `minWidth`: o macOS respeita, o Linux headless não, e o teste diverge.

## Sem display e em container

- Linux sem `DISPLAY` nem `WAYLAND_DISPLAY`: `--ozone-platform=headless`. Funciona sem xvfb, com screenshot. Mensagens de `ANGLE`/`eglInitialize` são só da GPU.
- Nesse modo o `safeStorage` não tem chaveiro: teste de sessão persistida pula no Linux e roda na CI de macOS.
- Em container: `--no-sandbox` por variável (`APP_E2E_NO_SANDBOX=1` definida na imagem do runner). O seccomp do Docker bloqueia o sandbox do Chromium.

## Stubs

| O quê | Como | Por quê |
|---|---|---|
| navegador | `shell.openExternal` vira um registro em `globalThis.__opened` | o login abriria o navegador de verdade; o teste lê a URL e o `state` |
| deep link | `app.emit("open-url", { preventDefault(){} }, url)` | mesmo handler do macOS, em qualquer SO |
| diálogos de arquivo | `dialog.showOpenDialog/showSaveDialog` com respostas fixas | diálogo nativo trava o teste |
| `window.confirm` | `page.evaluate(() => { window.confirm = () => true })` | no headless o diálogo nativo derruba o app; `page.on("dialog")` não resolve |
| Lixeira | `shell.trashItem = async () => {}` | `/tmp` não tem Lixeira; rejeita na hora |
| updates | `<APP>_DISABLE_UPDATES=1` | — |
| serviços pagos (IA, transcrição) | `<APP>_<SERVIÇO>_FAKE=1`: o main troca só o cliente externo por um roteirizado e mantém os handlers reais | testa o fluxo inteiro sem custo nem rede |

O main precisa ler `shell.openExternal`/`shell.trashItem` na hora da chamada (`(url) => shell.openExternal(url)`), senão o stub não pega.

## API falsa

- `http.createServer` em `127.0.0.1:0`, URL passada por `<APP>_API_URL`.
- Fixtures tipadas pelo contrato (`@repo/api-contract`): mudou o contrato, a fixture não compila.
- Registra todo pedido (`requests`) para asserção ("mandou o bearer", "chamou o logout").
- Alavancas por cenário: `revoke()` (tudo 401 → volta ao login), `newUser()`, falha de terceiro (409).
- Rota sem fixture responde 404 com `Sem fixture para <rota>`: falha alto, mostra o que faltou.
- Fluxo de rede do main sempre passa por um e2e contra ela: o `fetch` falso do vitest não reproduz as regras do `net.fetch` do Chromium.

## Hábitos

- Espere o efeito no lugar onde ele fica (arquivo gravado, pedido recebido pela API falsa), não só o texto "Salvo" na tela: o autosave pode estar pendente.
- Arquivo com testes encadeados (`beforeAll` + vários `test`): na falha, o Playwright descarta o worker e o `beforeAll` recria o estado. Leia só a primeira falha.
- `toBeDisabled()` vale para controles nativos, não para `<fieldset disabled>`: confira um botão de dentro.
- Se `app.close()` trava no Mac, `sample <pid> 3` antes de matar: `-[NSAlert runModal]` na thread principal é um diálogo de erro aberto, não deadlock.

## CI

- Linux: no container do runner, com `APP_E2E_NO_SANDBOX=1` e as libs do Electron na imagem.
- macOS: no runner LaunchAgent (sessão gráfica: as janelas aparecem na tela do Mac). É onde o `safeStorage` real e o comportamento de janela do Mac são testados.
- Jobs do desktop só quando o PR mexe em `apps/desktop/`, `packages/`, scripts de binários ou no lockfile (job `changes` com `if:`).
