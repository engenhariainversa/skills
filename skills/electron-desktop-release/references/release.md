# Build e release sem GitHub Releases

Tudo roda em runners próprios: sem minutos pagos e sem GitHub Releases. A tag é o registro; os arquivos ficam no servidor.

## Onde cada coisa roda

| O quê | Runner (labels) | Observação |
|---|---|---|
| `.dmg` + `.zip` (macOS arm64) | `self-hosted, macOS, ARM64, <app>-mac` | LaunchAgent num Mac (`scripts/setup-mac-runner.sh`) |
| `.exe` (NSIS), `.deb`, `.AppImage` | `self-hosted, <app>-ci` | Linux, electron-builder com wine num container (`scripts/package-win-linux.sh`) |
| `publish` | `self-hosted, <app>, deploy` | o runner do deploy, único com acesso à pasta servida |

Por quê Windows no Linux: um runner Windows só para empacotar custa uma máquina; o wine só grava ícone e versão no `.exe`. Sem e2e de Windows na CI, o empacotamento `--dir` roda em todo PR do desktop para pegar erro de config cedo.

## Versão

- Tag `desktop-vX.Y.Z`. O prefixo separa o desktop das tags do web/mobile no mesmo monorepo.
- `apps/desktop/package.json` fica em `0.0.0` no git. `scripts/set-version.sh` grava a versão da tag antes do build: ela vai no nome dos instaladores e nos `latest*.yml`.
- Pelo "Run workflow" (sem tag), o workflow só gera artefatos, sem publicar. Bom para testar o build.

## Notas de versão (obrigatórias)

Um arquivo TS lido pela página `/download`:

```ts
// apps/web/src/content/release-notes.ts — a mais nova no topo
export type ReleaseNote = { version: string; date: string /* AAAA-MM-DD */; items: string[] };
export const RELEASE_NOTES: ReleaseNote[] = [
  { version: "0.2.0", date: "2026-01-15", items: ["Você pode exportar em 4K.", "Corrigimos o login que pedia senha duas vezes."] },
];
```

- Escritas a partir de `git log desktop-v<anterior>..main`, para quem usa o app: sem jargão, sem número de card ou PR, sem o que a pessoa não percebe.
- Entram num PR **antes** da tag. O `release.sh` recusa a tag se a versão não estiver no arquivo.

## Lançar (`scripts/release.sh`)

`REPO=<org>/<repo> bash scripts/desktop/release.sh 0.2.0`. Rodar o script é a autorização da release. Ele:

1. usa um clone próprio (`~/.cache/<repo>-release`), sem mexer no checkout de trabalho;
2. confere que a `main` local está igual à `origin/main` e que o workflow existe nela;
3. exige as notas da versão;
4. confere se há runner online para cada label (avisa e pergunta: o job fica na fila até 24 h);
5. cria a tag anotada e envia; se ela já existe no mesmo commit, não faz nada; em outro commit, recusa;
6. mostra a URL do run (`gh run watch`).

## Workflow (`assets/workflows/desktop-release.yml`)

- Jobs `mac` e `win-linux` em paralelo. Cada um, logo depois do electron-builder:
  - `publish.sh --check mac|win-linux <versão> dist`: confere os nomes esperados e que cada `latest*.yml` tem `version: <versão>`. Falha antes de subir o artefato;
  - no Mac, `verify-mac-signature.sh dist` (ver `mac-signing.md`).
- Artefatos com `retention-days: 1`: só levam os arquivos até o `publish`.
- `publish` tem `needs: [mac, win-linux]`: **tudo junto**. Sem uma plataforma, nada vai ao ar e a versão anterior segue servida. Baixa os artefatos com o token do próprio workflow (`actions: read`).
- `concurrency` por ref, sem cancelar: uma release não atropela a outra.
- Mac dormindo ou fora do ar: o job espera até 24 h e roda sozinho quando ele volta; passado isso, "Re-run" na página do run.

## Publicar (`scripts/publish.sh`)

```
$DESKTOP_FILES_HOST_DIR/
├── 0.1.9/  …
├── 0.2.0/
│   ├── <app>-0.2.0-mac-arm64.dmg / .zip / .zip.blockmap / latest-mac.yml
│   ├── <app>-0.2.0-win-x64-setup.exe / .exe.blockmap / latest.yml
│   ├── <app>-0.2.0-linux-amd64.deb / -linux-x86_64.AppImage / latest-linux.yml
│   ├── release.json          { version, publishedAt, commit, files[] } (lido pelo web)
│   └── SHA256SUMS
└── latest -> 0.2.0
```

- Monta tudo em `.staging-<versão>-XXXX` (oculto: o nginx não serve) e só então `mv` para `<versão>/`.
- `latest`: `ln -sfn <versão> .latest.tmp` + `mv -T .latest.tmp latest`. O rename é atômico: nunca existe um instante sem `latest` ou com `latest` meio trocado.
- `KEEP=5`: apaga as versões mais antigas, nunca a que está em `latest`. Cerca de 1 GB por versão (cinco arquivos de ~200 MB).
- Versão já publicada: mesmo `SHA256SUMS` → não faz nada (re-run seguro); diferente → recusa. Arquivo publicado é imutável (o nginx manda `immutable`); para corrigir, publique outra versão.
- `DESKTOP_FILES_HOST_DIR` vem de uma variável do repositório (`vars.`), não fica no script.

## Nomes dos artefatos

Todo alvo que alguém procura pelo nome tem `artifactName` explícito no `electron-builder.config.cjs`:

| Alvo | Nome |
|---|---|
| dmg | `<app>-${version}-mac-${arch}.dmg` |
| zip (mac) | `<app>-${version}-mac-${arch}.zip` (via `mac.artifactName`; o padrão seria `…-arm64-mac.zip`) |
| nsis | `<app>-${version}-win-${arch}-setup.exe` |
| deb | `<app>-${version}-linux-amd64.deb` |
| AppImage | `<app>-${version}-linux-x86_64.AppImage` |

A lista mora no `publish.sh` e nas regex do `desktop-updates.ts`. A CI de PR com `--dir` não gera o zip: só o `--check` da release pega nome errado.

## Linux

- `.deb` é o download principal: instala o perfil do AppArmor e o `chrome-sandbox` com setuid, e declara `depends` das libs que os binários nativos carregam (`ldd resources/bin/linux-x64/* | grep "not found"`).
- AppImage é a alternativa (e o único que se atualiza sozinho no Linux). Precisa de `libfuse2`; no Ubuntu 24.04+ (`kernel.apparmor_restrict_unprivileged_userns=1`) só abre com `--no-sandbox`. Documente na página `/download`.

## Sem assinatura: o que a pessoa vê

Explique na `/download`:

- **macOS** (ad-hoc): botão direito no app → **Abrir** → confirmar; em versões novas, Ajustes do Sistema → Privacidade e Segurança → **Abrir mesmo assim**. Se aparecer "danificado": `xattr -dr com.apple.quarantine "/Applications/<App>.app"`.
- **Windows**: SmartScreen → **Mais informações** → **Executar assim mesmo**.
