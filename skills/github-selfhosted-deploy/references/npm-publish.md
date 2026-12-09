# Publicar um pacote do monorepo no npm (trusted publishing)

Leia quando um package do monorepo vai para o npm público. Arquivos: `assets/publish-npm.yml` (vai para
`.github/workflows/publish-<pacote>.yml`) e `assets/scripts/check-pack.mjs` (vai para
`packages/<pacote>/scripts/`, com `"pack:check": "node scripts/check-pack.mjs"`).

## Como funciona

Trusted publishing (OIDC): o npm confia num workflow específico de um repo específico, e o job troca o token OIDC do
GitHub por uma permissão de publicar. Não existe `NPM_TOKEN`, `NODE_AUTH_TOKEN` nem `.npmrc` com segredo.

Dois jobs:

| Job | Onde | O que faz |
|---|---|---|
| `check` | runner self-hosted de CI | `npm view <nome>@<versão>`: E404 = versão nova, segue; versão existente = nada a fazer; outro erro = falha. Typecheck, testes, build, `pack:check`, `npm pack`; o tarball sobe como artifact |
| `publish` | `ubuntu-latest`, `permissions: id-token: write` | Node 24, `npm install -g npm@latest` (trusted publishing exige npm ≥ 11.5.1), baixa o tarball e `npm publish ./<tarball> --access public` |

Por quê: o trusted publishing só aceita runner hospedado pelo GitHub, então só o job que publica sai do runner
próprio. Ele não instala nem builda: publica **o tarball que o `check` testou**, gasta menos de um minuto pago e
sai exatamente o que foi verificado.

Release = subir o `version` do `package.json` num PR. O workflow roda em todo push na `main` que toca o pacote e não
faz nada se a versão já está no npm.

## `pack:check`

Antes de empacotar, `check-pack.mjs` roda `npm pack --dry-run --json` e falha se:

- o tarball tem arquivo fora da allowlist (`dist/`, `README.md`, `LICENSE`, `package.json`): teste, fonte, `.env`,
  CHANGELOG interno;
- falta um arquivo obrigatório (entradas do `exports`, `README.md`, `LICENSE`);
- o manifesto publicado tem dependência `workspace:*` ou `@repo/*`: quem instala do npm não acha esses pacotes.

O pacote publicado não depende de nada interno: o que ele usa de `@repo/*` é embutido no bundle (tsup/rollup) ou
vira dependência pública.

## Configurar no npm (uma vez)

1. O pacote precisa existir: a primeira versão sai pelo `npm publish` local da pessoa dona do escopo (ou crie o
   pacote vazio na web).
2. npmjs.com → pacote → *Settings* → *Trusted publishing* → GitHub Actions: org/usuário, repo e o **nome do
   arquivo** do workflow (`publish-<pacote>.yml`). Renomear o arquivo quebra a publicação.
3. Valide com uma versão de patch sem mudança de código: se ela publicar pelo workflow, a configuração está certa.

## Armadilhas

- **`npm publish` falha com E422 sobre provenance** → o npm recusa provenance de repositório privado → sem
  `--provenance` em repo privado. Se o repo abrir, o trusted publishing gera provenance sozinho.
- **`ENEEDAUTH` / 404 no `publish` mesmo com o trusted publisher configurado** → npm antigo (o do Node 22 não
  basta), `id-token: write` ausente no job, nome do arquivo do workflow diferente do cadastrado, ou job rodando em
  self-hosted → confira os quatro nessa ordem.
- **`npm view` falha por rede e o job publica de novo** → só E404 significa "versão nova"; qualquer outro erro
  para o job (o `grep -q E404` do template).
- **Check obrigatório esperando para sempre** → este workflow usa `paths:` e não deve ser check obrigatório da
  `main`; o check obrigatório é o `ci` (`ci-selfhosted.md`).
