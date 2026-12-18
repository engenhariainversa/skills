# CLAUDE.md

Instruções para o Claude Code neste repositório. Lições em `docs/lessons/`, decisões em `docs/decisions/`.

## Antes de tudo

- Antes de depurar um erro, procure em `docs/lessons/` (`grep -ril "<trecho do erro>" docs/lessons`). Resolveu um
  erro que não era óbvio: registre uma lição, um arquivo por lição, formato em `docs/lessons/README.md`
  (Sintoma / Causa / Correção / Como evitar / Evidência).
- Decisão técnica ou de produto tomada no caminho: registre em `docs/decisions/<CARD>-<slug>.md` (formato em
  `docs/decisions/README.md`), um arquivo por card, sem numeração global.

## Processo

- Siga sozinho de spec → plano → histórias → PR → produção. Pare só por **decisão de produto nova** (algo que
  a spec não cobre e que muda o que o usuário vê ou paga) ou **bloqueio real** (credencial que só a pessoa
  tem, ação irreversível fora do combinado). Dúvida técnica: decida pelo mais simples alinhado ao repo,
  registre em `docs/decisions/` e siga.
- Deploy quebrado é trabalho seu: leia os logs, ache a causa, corrija, registre a lição e confira que
  produção voltou. Não reporte "o deploy falhou" e pare.
- Use o que a máquina já tem (`gh` autenticado, tokens em arquivos padrão, CLIs instalados) antes de pedir
  algo à pessoa. Só peça o que de fato não existe aqui.
- PR com CI verde: <mescle você mesmo | deixe a automação do repo mesclar> (o dono escolhe e edita esta linha).

## Git

- Mensagens de commit e títulos/corpos de PR em inglês, mesmo com a conversa em português.

## Desenvolvimento local

- Antes de qualquer `docker`/`docker compose`, rode `docker info > /dev/null 2>&1`. Daemon parado: avise e pare;
  não improvise um setup só no host.
- Suba o ambiente com o compose de dev:

  ```bash
  docker compose -f docker-compose.dev.yml up --build
  ```

  Ele traz credenciais do Postgres, `NEXT_PUBLIC_*` e portas; monta o código como volume para hot reload; o
  `backend` roda `db:migrate:deploy`, `db:seed` e `db:seed:dev` ao subir. Backend `:4050`, CMS `:4051`, landing `:4052`,
  Postgres `:${POSTGRES_DEV_PORT:-5433}`.
- Nenhum seed cria membro da equipe. Banco novo = primeiro acesso em `http://localhost:4051/setup`, com o
  `SETUP_TOKEN` que a API imprime no log (`docker compose -f docker-compose.dev.yml logs backend | grep SETUP_TOKEN`).
- `docker compose up` sem `-f` é a stack de **produção**: recusa subir sem os segredos. Não use localmente.
- Comandos por pacote sempre com `pnpm --filter <nome> <script>`, de preferência dentro do container. Nunca
  `cd apps/x && pnpm ...` em script, Dockerfile ou CI.
- Variável de ambiente nova: entra no `.env.example` com comentário, no bloco do app certo, no mesmo PR. Se é
  obrigatória em produção, também no `docker-compose.yml` com `${VAR:?VAR is required}`.
- O `.env` da raiz não chega sozinho a `apps/<x>` (Next e Prisma leem a pasta do próprio pacote). Rode pelo
  compose de dev ou exporte as variáveis.
- Formate só com a config do repo (`.prettierrc.json`, `pnpm format`) e lint com a config de
  `@repo/eslint-config`. Diff explodiu depois de formatar: restaure o arquivo e reaplique só a sua edição.

## Banco e migrations

- Nunca `prisma db push`: o script está desabilitado de propósito. Toda mudança de schema vira migration.
- Migration só sai do Prisma, **nunca com nome ou horário escolhido à mão**:
  `pnpm --filter @repo/database db:migrate:dev --name <descritivo>` (com banco) ou
  `pnpm --filter @repo/database db:migrate:new --name <descritivo>` (sem banco).
- Nunca edite nem renomeie migration que já está na `main`. A `main` ganhou migration no meio da história:
  apague a **sua** pasta e gere de novo. `pnpm --filter @repo/database db:migrate:lint` confere antes do push.
- Migrations são aditivas (expand/contract): coluna nova nasce opcional ou com default; remover/renomear é
  um segundo PR depois que nenhum código usa o antigo. Em produção elas rodam num passo do deploy, antes de
  trocar os containers.

## Build e testes

- Packages consumidos via `dist/` (`@repo/database` e outros com `build`): depois de mexer neles ou de um
  merge que os toque, `pnpm --filter <package> build` antes de testar/typecheckar quem consome.
- Mexeu num package compartilhado: rode o typecheck de **todos** os consumidores
  (`pnpm turbo run typecheck --filter=...<package>`), não só do app da história.
- Dependência importada em runtime vai em `dependencies` do pacote que importa. Só `@types/x` passa no
  typecheck e quebra a imagem (pnpm estrito). O `PR check` sobe as imagens de produção para pegar isso.
- Testes com banco: Postgres **desta worktree**, na porta do `.env` dela (`POSTGRES_DEV_PORT`), em UTC. Porta
  ocupada por outra cópia do repo = o teste cai no banco de outro agente; troque a porta, não reaproveite.
- `turbo run test` não repassa variáveis fora de `passThroughEnv`. Falta `DATABASE_URL` só via turbo: rode
  `pnpm --filter <pacote> test` ou acrescente a variável no `turbo.json`.
- Teste intermitente: `await` em toda interação, `findBy*` depois de ação assíncrona (não `getBy*`), seletor
  de store que devolve objeto/array novo com `useShallow`. Não reduza timeouts.

## Trabalho em paralelo (vários agentes)

- A história sai da `main` atual e volta para a `main` num PR pequeno. Sem branch de épico; precisou de código
  de outra história, espere ela entrar na `main` e faça rebase, nunca copie.
- Só comece uma história quando as dependências dela já estão na `main`.
- Escreva em arquivos do seu domínio, não em arquivos centrais:
  - model novo em `packages/database/prisma/models/<dominio>.prisma`;
  - backend: o módulo do domínio (`src/<dominio>/<dominio>.module.ts`) registra os próprios providers; o
    `AppModule` só ganha a linha de import quando o domínio é novo;
  - pacotes compartilhados: export por subcaminho do domínio (`@repo/graphql/<dominio>`), não no `index.ts`;
  - decisão: `docs/decisions/<CARD>-<slug>.md`; lição: `docs/lessons/AAAA-MM-DD-<slug>.md`.
- Conflito no `pnpm-lock.yaml`: aceite o da `main` e rode `pnpm install` de novo; nunca edite o lockfile à mão.
  PR que mexe em dependências: traga a `main` e rode `pnpm install --frozen-lockfile` antes de abrir.
