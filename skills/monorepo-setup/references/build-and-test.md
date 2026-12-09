# Build, Turborepo, packages compartilhados e testes

Leia ao criar um package, mexer no `turbo.json`, ou quando um teste/typecheck falha só em uma das formas de rodar.

## Turborepo (`assets/root/turbo.json`)

| Task | Configuração | Por quê |
|---|---|---|
| `codegen` | `dependsOn: ["^build"]`, outputs `schema.gql`, `src/generated/**` | geradores (schema GraphQL emitido pelo backend, SDK do client) importam packages já compilados |
| `build` | `dependsOn: ["^build", "codegen"]`, `env: ["NEXT_PUBLIC_*", "GIT_SHA", "BUILD_TIME"]` | constrói dependências antes; as `NEXT_PUBLIC_*` entram no hash do cache, senão o turbo devolve um bundle com a URL de outro ambiente |
| `typecheck`, `test` | `dependsOn: ["^build", "codegen"]` | packages consumidos via `dist/` precisam estar compilados antes de quem os importa |
| `test` | `passThroughEnv: ["DATABASE_URL", "DATABASE_URL_TEST", ...]` | o turbo 2 roda em modo estrito de env: variável não declarada não chega à task. Sintoma: `pnpm --filter backend test` passa e `turbo run test` falha com `DATABASE_URL must be set` |
| `dev` | `cache: false`, `persistent: true`, `dependsOn: ["^build"]` | servidores de dev não terminam; o `dist/` dos packages precisa existir antes |

Package sem a task (ex.: sem `codegen`) é ignorado nela; não precisa de script vazio.

## Packages: fonte ou `dist/`

- **Fonte** (`exports` → `./src/*.ts`, app Next com `transpilePackages`): `ui`, `graphql`, `brand`, `shell`. Hot
  reload atravessa o package e não há passo de build.
- **`dist/`** (`main`/`types` em `dist/`, script `build`): tudo que o backend NestJS (CommonJS), o mobile ou um
  script Node importa: `database` (Prisma client), `api-contract` (zod), regras de domínio compartilhadas.
- Regra prática: um package consumido por algo que não é Next vai para `dist/`.

Consequências de `dist/` que pegam agentes:

- Depois de mexer no package, ou de um merge que o toque, `pnpm --filter <package> build` antes de testar ou
  typecheckar quem consome. Sintoma: `Module '"@repo/x"' has no exported member 'y'` com o export no fonte.
- Mexeu num package compartilhado: typecheck de **todos** os consumidores, não só do app da história:
  `pnpm turbo run typecheck --filter=...@repo/<package>` (o `...` antes do nome inclui quem depende dele).
- `prisma generate` não roda se o `pnpm install` pulou scripts: `pnpm --filter @repo/database build`.

Design system (`packages/brand`, `packages/ui`) e o shell das SPAs (`packages/shell` ou `packages/ui/shell`):
skills `web-design-system` e `spa-app-shell`.

## pnpm estrito

- Cada pacote só enxerga o que declara. `import 'x'` com só `@types/x` declarado passa no `tsc` e no dev (se `x`
  existir hoisted por outra dependência) e quebra a imagem de produção com `Cannot find module 'x'`. Declare em
  `dependencies` do pacote que importa; `import type` não conta.
- O app mobile tem as próprias pegadinhas de dependência não declarada (Babel, Metro): skill `react-native-mobile-app`.
- `node-linker=hoisted` no `.npmrc` só como último recurso (afeta o repo todo e esconde o erro acima).
- **Lockfile depois de merge limpo** (`ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY` / `Broken lockfile` só na CI):
  peers opcionais mudam o id da variante e o merge textual perde uma entrada. Traga a `main`, rode
  `pnpm install` e confira com `pnpm install --frozen-lockfile` antes de abrir o PR.
- **`pnpm install` num container com o repo montado** cria `.pnpm-store/` dentro do repo (dezenas de milhares de
  arquivos no `git add -A`). Aponte o store para fora: `-e npm_config_store_dir=/tmp/pnpm-store`; `.pnpm-store`
  no `.gitignore`.
- **`node_modules` instalado no container e usado no host** (ou o contrário): binários opcionais da outra
  plataforma (`Cannot find module @rollup/rollup-<os>-<arch>`). `CI=true pnpm install --frozen-lockfile` recria
  sem pedir TTY; depois rebuild dos packages `dist/`.

## Testes com banco

- **Um Postgres por worktree, porta própria.** Duas cópias do repo (agentes em paralelo) não podem dividir a
  porta: a segunda a subir falha, ou pior, o teste de uma conecta no banco da outra e apaga dados alheios. A porta
  vem do `.env` da worktree (`POSTGRES_DEV_PORT`, `DATABASE_URL_TEST`); o compose de dev já lê dela. Sem compose:

  ```bash
  docker run -d --name <projeto>-test-<worktree> -p <porta-livre>:5432 \
    -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=test \
    postgres:16-alpine -c timezone=UTC
  ```

  Escolha a porta conferindo antes (`docker ps --format '{{.Ports}}'`, `ss -ltn`). Container de teste tem nome
  com a worktree e é descartável.
- **UTC sempre** (`-c timezone=UTC`): as colunas `timestamp` sem fuso são gravadas em UTC pelo Prisma.
- No CI o Postgres de serviço sobe em porta aleatória: skill `github-selfhosted-deploy`.
- Testes que não precisam de banco não devem carregar o `globalSetup` de banco; deixe-os rodar sem Docker.

## Testes intermitentes

- `findBy*` (ou `waitFor`) depois de qualquer ação assíncrona; `getBy*` só para o que já está na tela.
- `await` em toda interação (`await user.click(...)`, `await fireEvent...` no React Native Testing Library).
- Seletor de store (zustand) que devolve objeto ou array novo a cada chamada: `useShallow`, senão loop de render.
- Sob a carga paralela do `turbo run test`, testes com muito `userEvent` passam do timeout padrão. Aumente
  `testTimeout`/`asyncUtilTimeout` na config; não reduza, não use sleeps.
- Mock de client (Apollo etc.) criado dentro do render: instância nova a cada render, efeito em loop. Crie fora.

## Formatação e lint

- `.prettierrc.json` real na raiz, com o estilo do código. Sem config, `prettier --write` reformata o arquivo
  inteiro (aspas, 80 colunas) e o diff explode. Diff grande depois de formatar: restaure e reaplique a edição.
- ESLint declarado nos apps e config flat compartilhada (`@repo/eslint-config/next`). Sem `eslint` declarado o
  `lint` não roda nada (`ESLint must be installed`) ou quebra com outra major; e lint que nunca roda no CI
  apodrece sem ninguém ver.

## Outras lições

- Script shell chamado no CI: `bash scripts/x.sh`, não `./scripts/x.sh` (o bit executável se perde fácil).
- Dois arquivos na mesma pasta que só diferem na caixa (`Foo.tsx` e `foo.ts`) quebram o `tsc` no macOS/Windows.
- Container de dev de um serviço só monta o código dele: testes de outro pacote ali rodam a cópia da imagem.
  Rode no serviço do próprio pacote ou rebuild antes.
