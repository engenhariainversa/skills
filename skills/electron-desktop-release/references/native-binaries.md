# Binários nativos embutidos (ffmpeg, whisper.cpp e afins)

Quando o app roda um executável de terceiro, ele vai dentro do instalador, fora do asar, e é fixado por hash. Nunca "o que estiver no PATH" em produção.

## Layout

```
scripts/bin/
├── manifest.json        url + sha256 do arquivo + binDir + sha256 de cada executável, por plataforma
└── fetch.sh             baixa, confere, copia e grava resources/bin/<plat>/manifest.json
apps/desktop/
├── resources/bin/<plat>-<arch>/   (no .gitignore)
└── scripts/verify-binaries.mjs    confere contra o manifesto
```

Modelos: `assets/bin-manifest.json`, `scripts/fetch-binaries.sh`, `scripts/verify-binaries.mjs`.

## Regras

- **Fixe por SHA-256** o arquivo baixado e cada executável. Nunca tag `latest` (muda todo dia e quebra o hash).
- **Cache de vendor**: o arquivo baixado fica em `$APP_VENDOR_CACHE/<sha256>-<nome>` e é reaproveitado sem rede. Quem publica builds prontas costuma apagar as antigas; com o cache, o build segue enquanto você atualiza o manifesto. Espelhe o arquivo num lugar seu (bucket, a própria pasta de arquivos) para não depender só do cache.
- **Verificação**: `verify-binaries.mjs` no `postinstall` só avisa (máquina nova, Docker do web, worktree novo); com `--strict` (CI e antes do electron-builder) a falta é erro. Hash errado é sempre erro. `--platform=win32-x64` confere outra plataforma no runner Linux.
- **Por plataforma no electron-builder**: `extraResources` dentro de `mac`, `win` e `linux`, com a plataforma escrita por extenso. `${platform}` vira a máquina que builda, não o alvo; só `${arch}` segue o alvo.
- **Build local no Mac** (quando não há build pronta confiável): script que compila de fontes fixadas por hash, em cache do Actions pela chave `hashFiles('scripts/bin/**')`. O `manifest.json` local registra as fontes usadas; o verify confere contra o manifesto do repo.
- **Resolução no main**: empacotado → `process.resourcesPath/bin/<plat>-<arch>`; em dev → `apps/desktop/resources/bin/<plat>-<arch>`, com o PATH como último recurso só em dev.
- **Linux**: `ldd <binário> | grep "not found"` antes de depurar; o que faltar vai no `deb.depends` e na imagem do runner.
- **Licença**: copie o `LICENSE` da build junto e prefira builds LGPL quando o app não é GPL.

## Conferir depois de empacotar

```bash
ls dist/win-unpacked/resources/bin    # só win32-x64
ls dist/linux-unpacked/resources/bin  # só linux-x64
```

O build não falha se a plataforma errada entrar no pacote; só o `ls` (ou um teste que olha a pasta) pega.

## Worktree novo

`resources/bin/` fica fora do git: um worktree novo nasce sem binários. Ligue antes de rodar e2e: `ln -s <checkout com binários>/apps/desktop/resources/bin/<plat> apps/desktop/resources/bin/<plat>`.
