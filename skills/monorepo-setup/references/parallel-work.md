# Vários agentes (ou pessoas) no mesmo monorepo ao mesmo tempo

Leia antes de quebrar o trabalho em épicos/histórias e soltar mais de um agente no repo, e antes de montar o CI. O monorepo desta skill aguenta bem um fluxo sequencial; em paralelo, ele quebra exatamente nos arquivos que todo mundo toca. As regras abaixo saíram de um caso real e valem para qualquer projeto neste formato.

## O caso

Monorepo NestJS GraphQL + Prisma, 4 apps Next.js e 1 app Expo. O trabalho foi planejado em 11 épicos e 40 histórias, lançados quase juntos, cada um com seu agente. Fluxo: história → branch do épico → `main`, com deploy automático em staging a cada merge na `main`.

O que aconteceu:

- Depois do primeiro merge num épico, os PRs das outras histórias passaram a conflitar com ele. O merge automático desistiu após 3 tentativas e o trabalho ficou parado.
- Dois deploys derrubaram o staging: um provider Nest usado sem estar registrado no módulo e uma dependência importada que não estava no `package.json` (passava no dev porque o pacote existia hoisted no `node_modules`, mas a imagem de produção, com `--frozen-lockfile` e filtro, não o tinha).
- Juntar os épicos na `main` exigiu um agente só para integrar, por cerca de um dia.

Causas:

1. **Paralelismo sobre base velha**: cada agente partiu de uma `main` que deixou de existir minutos depois.
2. **Arquivos que toda história edita**: `schema.prisma` único, `app.module.ts`, o `index.ts` dos pacotes de GraphQL e tipos, `docs/decisions.md` numerado, `pnpm-lock.yaml`, variáveis nos composes. Dois agentes editando a mesma região do mesmo arquivo = conflito garantido.
3. **Migrations com timestamp escrito à mão**: timestamps repetidos, a mesma migration copiada com nomes diferentes, ordem que não bate com a história real do schema.
4. **Branches de épico de vida longa**: um épico precisava de código do outro, copiava, e os dois chegavam à `main` com modelos e migrations duplicados.
5. **CI que não monta a imagem de produção**: typecheck e lint passam com provider faltando no módulo e com dependência ausente do `package.json`. Só o boot do container de produção pega isso, e ele só acontecia no deploy.

## Regras

### Fluxo de branches

- **História sai da `main` e volta para a `main`**, num PR pequeno. Sem branch de épico de vida longa: épico é agrupamento no quadro, não no git.
- Precisou de algo de outra história? Espere ela chegar na `main` e faça rebase. Nunca copie código entre branches.

### Quanto paralelismo

- **Padrão: uma história por vez.** O ganho de soltar dez agentes some no primeiro conflito.
- **2 a 3 em paralelo só em áreas diferentes**: apps diferentes, domínios diferentes do backend, sem migration em mais de uma delas. Se duas histórias mexem no mesmo domínio ou ambas criam migration, são sequenciais.
- **Respeite dependências**: uma história só começa quando aquilo de que depende já está na `main` (merge feito, não "PR aberto").
- Ao planejar os épicos, já marque as dependências no card e quais histórias tocam schema; isso decide a ordem.

### Sem arquivo central que todo mundo edita

A estrutura do repo precisa deixar cada história escrever em arquivos próprios:

| Ponto de conflito | Em vez disso |
|---|---|
| `schema.prisma` único | `packages/database/prisma/schema.prisma` só com `generator` e `datasource`; **um arquivo por domínio** em `prisma/models/<dominio>.prisma` (Prisma ≥ 6.7, `"prisma": { "schema": "./prisma" }`) |
| `app.module.ts` crescendo a cada feature | **um módulo Nest por domínio** (`src/<dominio>/<dominio>.module.ts`) que registra os próprios providers e é importado **uma vez** no `AppModule`. Feature nova dentro do domínio não toca o `AppModule` |
| `index.ts` único em `@repo/graphql`/`@repo/types` | **exports por subcaminho por domínio** (`"./billing": "./src/billing/index.ts"`); o consumidor importa `@repo/graphql/billing`. Barrel na raiz do pacote vira ponto de conflito e de import circular |
| `docs/decisions.md` numerado (ADR-001, 002...) | **um arquivo por card** em `docs/decisions/<CARD>-<slug>.md`, sem numeração global. Dois agentes nunca disputam o "próximo número" |
| `pnpm-lock.yaml` | inevitável; por isso dependência nova é motivo para a história ser sequencial, e o conflito se resolve rodando `pnpm install` sobre a `main` atual, nunca editando o lockfile à mão |
| variáveis nos composes e `.env.example` | blocos comentados por domínio/app, variável nova no fim do bloco certo |

### Migrations

- **Só via Prisma**: `db:migrate:dev --name <descritivo>` com banco, `db:migrate:new --name <descritivo>` sem banco. Nunca criar a pasta nem escrever o timestamp à mão; nunca editar migration que já está na `main`.
- Se a `main` ganhou migration enquanto a história andava: traga a `main`, apague a migration da história e gere de novo. O timestamp novo fica depois da última da `main`.
- **O CI barra** (`assets/packages/database/scripts/check-migrations.mjs` no `pr-check.yml`): migration nova que ordena antes ou empata com a última da `main`, migration da `main` editada ou removida, nome fora do formato do Prisma, timestamp repetido ou redondo, e migrations que, aplicadas do zero num Postgres vazio, não reconstroem o schema. Detalhes: `migrations.md`.

### Um banco por worktree

Cada agente trabalha na própria worktree e precisa do **próprio Postgres, numa porta própria**. Com a porta fixa do template, o segundo agente ou não sobe o banco ou, pior, roda os testes contra o banco do primeiro e um apaga os dados do outro no meio da suíte. Na criação da worktree: `.env` com `POSTGRES_DEV_PORT` e `DATABASE_URL_TEST` numa porta livre, Postgres em UTC. Receita em `build-and-test.md`.

### CI de PR monta o que vai para produção

`assets/github/pr-check.yml`: em todo PR para a `main`, monta **todas as imagens Docker de produção** (`docker compose build`), roda as migrations num banco vazio com o mesmo comando do deploy, sobe todos os serviços com `up --wait` e espera os healthchecks. É isso que pega provider sem registro (o Nest morre no boot) e dependência fora do `package.json` (o `pnpm install --frozen-lockfile` da imagem ou o `require` em runtime falha). Nunca no runner de deploy: o CI não deve disputar a máquina nem os nomes de container com a produção. O template usa runner hospedado do GitHub; CI em runners self-hosted próprios (separados do de deploy): skill `github-selfhosted-deploy`.

### Merge e deploy

- **Quem mescla: com CI verde, a automação do repo ou o próprio agente, se o dono autorizou** (linha "Processo" do `CLAUDE.md`). Sem essa autorização, o agente da história não mescla. "Automação" aqui é o que você usa para mesclar sem o agente: merge queue ou auto-merge do GitHub (`gh pr merge --auto`), um bot, um orquestrador de agentes ou uma pessoa revisando. Sem autorização, o agente abre o PR e para. Em qualquer caso os merges saem um de cada vez, com CI verde, e a `main` fica sempre deployável.
- `gh pr merge --auto` só espera o CI se houver check obrigatório na proteção da `main`; sem proteção, ele mescla **na hora**, com o CI ainda rodando. Configure a proteção (job `ci`) antes de ligar o auto-merge.
- Se o fluxo exige que o agente mescle (ex.: não há merge queue, auto-merge nem bot), a permissão tem que estar liberada no Claude Code da máquina (`Bash(gh pr merge:*)` em `permissions.allow`); senão o agente trava num prompt que ninguém vê.
- **Se a sua automação pausa quando um deploy falha** (muitos bots e orquestradores fazem isso, e convém que façam), depois da correção alguém precisa retomá-la explicitamente; se ninguém retomar, o trabalho para sem aviso. Ao corrigir um deploy quebrado, inclua "retomar a automação" no checklist do card da correção.

## Checklist ao planejar um épico com vários agentes

1. Cada história tem dependências declaradas e diz se toca schema, dependências (`package.json`) ou compose.
2. Histórias que tocam schema ou dependências: em fila, uma por vez.
3. No máximo 2–3 em paralelo, em apps/domínios diferentes, todas saindo da `main` atual.
4. O repo já tem schema em pasta, módulo por domínio, exports por subcaminho, `docs/decisions/` por card e `docs/lessons/` por arquivo (se não tem, essa é a primeira história, sozinha).
5. Cada worktree tem o próprio Postgres numa porta própria.
6. `pr-check.yml` ativo e o job `ci` exigido na proteção da `main` antes de soltar o primeiro agente.
7. Merge com CI verde, um por vez (automação ou agente autorizado pelo dono); se a automação pausa quando um deploy falha, alguém responsável por retomá-la.

## Armadilhas de git e CI com várias branches

Formato: sintoma → causa → regra.

- **Marcadores `Temporary merge branch 1/2` aninhados no meio do arquivo** → merge criss-cross: duas branches já
  mesclaram uma à outra, `git merge-base --all` devolve duas bases e a estratégia `ort` mescla uma base virtual →
  `git merge --abort && git merge -s resolve <branch>`; depois confira `git diff --stat` e rode o typecheck
  (`-s resolve` não detecta renomeação).
- **`Broken lockfile` / `no entry for '<pacote>@...'` depois de um merge que não deu conflito** → um peer novo
  mudou a chave de variante do pacote e o merge textual manteve a antiga → `pnpm install --no-frozen-lockfile`
  (o `CI=true` liga o frozen por padrão) e commite o lockfile junto com o merge. Nunca edite o lockfile à mão.
- **PR sem nenhum check (`gh pr view --json statusCheckRollup` devolve `[]`)** → o PR conflita com a `main`; sem
  merge commit de teste o GitHub não dispara `pull_request` → traga a `main` para a branch, resolva e dê push.
- **CI falha em ~3 s, sem log nenhum** → billing do GitHub Actions (pagamento pendente ou limite de gasto), não o
  código → `gh run view <id>` sem `--log-failed` mostra a anotação. Não há o que corrigir no repo; avise o dono.
- **`cd apps/x && pnpm dev &` e o comando seguinte roda na pasta errada** → o `&` manda a lista inteira para um
  subshell, e o `cd` morre com ele → caminho absoluto ou `pnpm --filter x dev &`; nunca dependa de `cd` em
  background.
- **Worktree com `node_modules` instalado no container quebra no host** (`Cannot find module @rollup/rollup-<os>-<arch>`,
  `has no exported member`) → binários da plataforma do container e packages `dist/` desatualizados →
  `CI=true pnpm install --frozen-lockfile`, `pnpm --filter @repo/database db:generate` e build dos packages
  depois de cada merge (detalhe em `build-and-test.md`).
