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

## Vitest no backend NestJS

O esbuild do Vitest não emite `emitDecoratorMetadata`; sem ele, o DI do Nest recebe `undefined` em todo
construtor. Troque o transformador pelo SWC (`unplugin-swc` e `@swc/core` em `devDependencies`). Convenção:
unitários em `src/**/*.test.ts`, integração com banco em `test/**/*.test.ts`.

```ts
// apps/backend/vitest.config.ts
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { testDatabaseUrl } from './test/test-db-url';

export default defineConfig({
  // SWC em vez de esbuild: o Nest precisa de emitDecoratorMetadata.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    fileParallelism: false, // um banco para todos os arquivos: um arquivo por vez
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: testDatabaseUrl(),
      JWT_SECRET: 'test-secret',
      NODE_ENV: 'test',
      // Todo worker, cron e dispatcher desligado; o teste chama tick()/drain() quando quer.
      JOBS_WORKER_DISABLED: '1',
    },
  },
});
```

**Banco de teste irmão.** Os testes usam `<db>_test` no mesmo Postgres de dev: nunca apagam os dados que você usa
no navegador e não pedem outro container. O `globalSetup` cria o banco se faltar e aplica as migrations.

```ts
// apps/backend/test/test-db-url.ts
function withDatabase(base: string | undefined, name: (current: string) => string): string {
  if (!base) throw new Error('DATABASE_URL must be set to run the backend tests');
  const url = new URL(base);
  url.pathname = `/${name(url.pathname.slice(1))}`;
  return url.toString();
}
// Idempotente: chamado de novo sobre a URL de teste, não vira `<db>_test_test`.
export const testDatabaseUrl = (base = process.env.DATABASE_URL) =>
  withDatabase(base, (db) => (db.endsWith('_test') ? db : `${db}_test`));
export const adminDatabaseUrl = (base = process.env.DATABASE_URL) => withDatabase(base, () => 'postgres');
```

```ts
// apps/backend/test/global-setup.ts
import { execSync } from 'child_process';
import { PrismaClient } from '@repo/database';
import { adminDatabaseUrl, testDatabaseUrl } from './test-db-url';

export default async function setup() {
  const testUrl = testDatabaseUrl();
  const name = new URL(testUrl).pathname.slice(1);
  const admin = new PrismaClient({ datasources: { db: { url: adminDatabaseUrl() } } });
  try {
    const rows = await admin.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${name}) AS "exists"`;
    if (!rows[0]?.exists) await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.$disconnect();
  }
  execSync('pnpm --filter @repo/database db:migrate:deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}
```

**Só unitários, sem Postgres.** Um segundo config, sem `globalSetup` e com URL fictícia (o Prisma só conecta na
primeira query, então importar o client não falha):

```ts
// apps/backend/vitest.unit.config.ts
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    env: { DATABASE_URL: 'postgresql://x:x@localhost:5432/x', JWT_SECRET: 'test-secret', NODE_ENV: 'test', JOBS_WORKER_DISABLED: '1' },
  },
});
```

Script `"test:unit": "vitest run -c vitest.unit.config.ts"`; rode com `pnpm --filter backend test:unit`. Não herde
do config principal com `mergeConfig`: ele concatena arrays e o `globalSetup` de banco continua lá.

**Gerar artefatos sem Postgres:**

- `schema.gql` (code-first) só é escrito no boot do Nest. Suba com URL fictícia e pare depois que o arquivo
  aparecer: `DATABASE_URL=postgresql://x:x@localhost:5432/x pnpm --filter backend start`. Funciona enquanto nenhum
  provider fizer query no `onModuleInit`.
- SQL de migration sem banco: `db:migrate:new` (`migrations.md`), que roda `prisma migrate diff` entre o schema do
  `HEAD` e o atual. A CLI do Prisma exige `DATABASE_URL` mesmo sem tocar no banco: passe a fictícia.

**Alternativa sem Docker: PGlite.** Postgres em WASM (`@electric-sql/pglite`), em memória, roda as migrations
reais e deixa a suíte rodar numa máquina sem Docker. Use como fallback: com `DATABASE_URL_TEST` definida, Postgres
de verdade; sem ela, PGlite.

- Reset entre testes com `DELETE FROM <tabela raiz>` (as FKs com `ON DELETE CASCADE` levam o resto), não com
  `TRUNCATE`: no PGlite o `TRUNCATE ... CASCADE` recria os arquivos das tabelas e custa segundos por teste.
- Com Drizzle há driver pronto (`drizzle-orm/pglite`). **Com Prisma exige driver adapter** para PGlite: valide na
  versão do Prisma do repo antes de adotar; se não fechar, fique no Postgres por worktree.

**Dublês que valem para qualquer teste de backend:**

- **`server-only`** lança fora do bundle de servidor do Next. Em código compartilhado testado no Vitest, troque por
  um stub vazio via alias: `resolve: { alias: { 'server-only': path.join(__dirname, 'test/server-only.ts') } }`,
  com `export {};` no arquivo.
- **`fetch` fake que lança para URL não mapeada.** Rotas por regex; o que não bate falha alto, em vez de sair para a
  rede ou devolver uma resposta genérica que esconde a chamada errada:

  ```ts
  import { vi } from 'vitest';

  type Route = [RegExp, (url: string, init?: RequestInit) => Response | Promise<Response>];

  export function stubFetch(routes: Route[]) {
    const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const hit = routes.find(([re]) => re.test(url));
      if (!hit) throw new Error(`fetch inesperado nos testes: ${url}`);
      return hit[1](url, init);
    });
    vi.stubGlobal('fetch', fn);
    return fn;
  }
  ```

  Para `fetch` injetado num provider, a mesma ideia como fila: cada chamada consome a próxima resposta e grava o
  pedido; fila vazia lança.
- **Teste que dispara job espera o estado terminal.** Job, fila ou SSE que o teste iniciou e não esperou continua
  rodando no teste seguinte, depois de o `beforeEach` zerar os fakes, e quebra um teste que não tem nada com isso.
  Espere o job chegar a `done`/`failed` (ou chame `drain()`) antes de sair.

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
