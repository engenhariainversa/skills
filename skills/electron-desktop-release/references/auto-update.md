# Auto-update servido pelo próprio servidor

## Desenho

```
app instalado ── GET https://<dominio>/api/desktop/updates/latest-mac.yml
                 └─ web lê $DESKTOP_FILES_DIR/latest/release.json → 302 /desktop/files/0.2.0/latest-mac.yml
              ── GET …/updates/<app>-0.2.0-mac-arm64.zip → 302 → nginx de arquivos (range, cache)

navegador ── /download (página)          → botões da versão atual + notas de versão
          ── /api/desktop/download/mac   → 302 para o .dmg atual (links estáveis: mac, windows, deb, linux)
```

```
Cloudflare → túnel → proxy nginx ─┬─ web            (/download, /api/desktop/*)
                                  └─ <app>-desktop-files (/desktop/files/<versão>/<arquivo>)
```

Por quê URL fixa com 302 e não apontar o app direto para a pasta: a URL gravada no app instalado nunca muda, e o servidor decide qual versão é a atual lendo um arquivo. Trocar de hospedagem (outro disco, um bucket) é mudar o 302.

## App (`assets/src/main/updater.ts`)

- `electron-updater` com `publish: [{ provider: "generic", url: "https://<dominio>/api/desktop/updates", channel: "latest" }]` no electron-builder. Ele gera os `latest*.yml` e os `.blockmap` (download diferencial).
- `createUpdater({ updater, enabled, onStatus })`: o `autoUpdater` real é injetado pelo `index.ts`; o teste usa um `EventEmitter`.
- Liga só com `app.isPackaged` e sem `<APP>_DISABLE_UPDATES=1`.
- Checa na abertura e a cada 6 h (`setInterval(…).unref()`), baixa sozinho (`autoDownload`) e instala ao sair (`autoInstallOnAppQuit`), ou na hora por "Reiniciar e atualizar" (`quitAndInstall(false, true)`).
- Estado para o renderer (tela Sobre): `disabled | idle | checking | downloading(version, progress) | none | ready(version) | error(primeira linha)`. `check()` não dispara de novo enquanto checa, baixa ou já está pronto.
- Rejeição de `checkForUpdates()` sem evento `error` também vira erro.

Por plataforma:

| Plataforma | Atualiza sozinho? |
|---|---|
| macOS | só com Developer ID (o Squirrel.Mac confere a assinatura); baixa o `.zip` |
| Windows (NSIS) | sim, mesmo sem assinatura |
| Linux AppImage | sim |
| Linux `.deb` | não: a pessoa instala o novo por cima (a tela Sobre mostra o link) |

## Web (`assets/server/desktop-updates.ts`)

- Monta a pasta só para leitura: `${DESKTOP_FILES_HOST_DIR}:/desktop:ro` e `DESKTOP_FILES_DIR=/desktop`.
- `resolveUpdateFile(file)`: nome validado por regex (`yml|zip|dmg|exe|AppImage|deb|blockmap`), precisa estar no `files[]` do `release.json` → 302 com `Cache-Control: no-store`; senão 404.
- `resolveDesktopDownload(platform)`: `mac`, `windows`, `deb`, `linux` (AppImage) → 302 para o instalador atual.
- `latestDesktopDownloads()`: para a página `/download`. Sem versão publicada: "Em breve".
- Origem pública por `APP_URL` (atrás do proxy, `req.url` é a interna).
- O deploy faz `mkdir -p` da pasta antes do `compose up`, para ela não nascer com dono root.

## nginx de arquivos (`assets/nginx/`)

Um container nginx só para isso, na rede do proxy, sem porta publicada, `read_only`, pasta montada `:ro`.

- Serve só `/desktop/files/<X.Y.Z>/<arquivo>`. `latest/`, ocultos (`.staging-*`, `.latest.tmp`) e o resto: 404.
- `sendfile` e range (206) nativos.
- Cache:
  - arquivo com versão no caminho: `public, max-age=31536000, immutable`, **sem** `always` (só em 2xx/3xx: um 404 não fica guardado como imutável na CDN);
  - `*.yml` e `*.json`: `no-cache` (sempre confere);
  - instaladores: `Content-Disposition: attachment; filename="<arquivo>"`.
- No proxy (`proxy-location.conf`): `proxy_buffering off` (~200 MB passam direto, sem arquivo temporário no proxy), `proxy_read_timeout 300s`, upstream por variável (o nginx re-resolve o container).

Cloudflare: o limite de 100 MB do plano grátis é de upload, não de download. O cache guarda arquivos de até 512 MB; `.dmg`, `.exe` e `.zip` são cacheados por padrão, `.deb` e `.AppImage` vêm sempre da origem.

## Teste

- `updater.test.ts`: desligado não chama nada; disponível → baixando → progresso → pronto → `install()` chama `quitAndInstall(false, true)`; `install()` antes de pronto é `false`; erro guarda só a primeira linha; rejeição sem evento vira erro.
- `desktop-updates.test.ts` com pasta temporária: sem pasta (`unconfigured`), sem `latest` (`none`), arquivo fora do `files[]` (404), nome com `../` (404), 302 certo para cada plataforma.
- nginx: `curl -I` com e sem `Range: bytes=0-99` (206), um 404 sem `immutable`, `latest-mac.yml` com `no-cache`.
