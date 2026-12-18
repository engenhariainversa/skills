# Migrations (Prisma) no monorepo

Leia antes de criar a primeira migration, de mexer no CI ou no deploy, ou quando o `migrate deploy` falhar.

## Onde cada coisa roda

| Ambiente | Quem roda `migrate deploy` | Por quê |
|---|---|---|
| Dev | o `command` do `backend` no `docker-compose.dev.yml`, no boot | subir do zero deixa o banco pronto |
| CI (`pr-check.yml`) | `docker compose run --rm --no-deps backend pnpm --filter @repo/database db:migrate:deploy` num banco vazio | testa o mesmo comando do deploy, desde a primeira migration |
| Produção | **passo do deploy**, o mesmo comando, num container avulso da imagem nova, **antes** de recriar os serviços | se a migration falhar, a versão antiga segue no ar; com mais de uma réplica, ninguém disputa a migration no boot |

A sequência completa do deploy (gerar `.env`, build, migrations, `up --wait`, health, rollback) está na skill
`github-selfhosted-deploy`. O backend de produção **não** roda migration no `CMD`: boot que migra transforma
uma migration quebrada em container reiniciando em loop e site fora do ar.

Seed idempotente pode ir no mesmo passo: `... db:migrate:deploy && pnpm --filter @repo/database db:seed`. Só o de produção (`db:seed`): o `db:seed:dev` nunca entra no deploy, e nenhum dos dois cria admin (primeiro acesso por `/setup`).

Variante aceitável para um app único sem réplicas (ex.: Next com Drizzle): migrar no `register()` da
`instrumentation.ts`, com `process.exit(1)` em falha. Continua valendo: migration aditiva.

## Gerar uma migration

- Com banco (compose de dev): `pnpm --filter @repo/database db:migrate:dev --name <descritivo>`.
- Sem banco (sessão do agente sem Docker): `pnpm --filter @repo/database db:migrate:new --name <descritivo>`
  (`assets/packages/database/scripts/new-migration.mjs`): timestamp do relógio em UTC e SQL por
  `prisma migrate diff` do schema em `HEAD` (ou `--from <ref>`) até o atual. Com `SHADOW_DATABASE_URL`, parte
  das migrations commitadas, como o `migrate dev`.
- **Nunca** crie a pasta nem escreva o timestamp à mão: agentes escolhem horários "redondos" do mesmo dia e
  branches paralelas colidem.
- **Nunca** edite nem renomeie migration que já está na `main` (os bancos já a têm em `_prisma_migrations`).
- `db:push` existe só para falhar com a explicação: `push` deixa o banco diferente do histórico.

## O que o CI barra (`scripts/check-migrations.mjs`)

`pnpm --filter @repo/database db:migrate:lint` (no CI com `MIGRATIONS_BASE_REF=origin/<base>` e `fetch-depth: 0`):

- migration da base removida, renomeada ou com SQL editado;
- nome fora de `<AAAAMMDDHHMMSS>_<snake_case>`, timestamp inválido, no futuro ou redondo (`HH0000`);
- timestamp repetido entre duas pastas;
- migration nova que ordena antes (ou empata) com a última da base;
- pasta sem `migration.sql`;
- com `SHADOW_DATABASE_URL`: SQL das migrations que não reproduz o schema.

Depois do `migrate deploy` num banco vazio, `db:migrate:check` (`prisma migrate diff --from-schema-datasource
--to-schema-datamodel --exit-code`) pega migration faltando. O deploy roda o mesmo check em produção (drift).

O Prisma aplica por ordem de nome: uma migration de branch velha com timestamp anterior à última da `main` é
aplicada fora de ordem, ou pulada em quem já está à frente, e só quebra em produção. Por isso o CI barra.

## Regras de schema em produção

- **Só aditivas (expand/contract), sem "down"**: coluna nova nasce opcional ou com default; remover ou renomear é
  outro PR, depois que nenhum código em produção usa o antigo. Assim o rollback da imagem continua funcionando
  com o banco já migrado.
- Backup antes de migrar (`pg_dump`) é passo do deploy; veja `github-selfhosted-deploy`.

## Lições

- **Migration renomeada → P3009 no banco de testes reaproveitado**: o banco tinha a migration com o nome antigo;
  a pasta nova é vista como outra, o SQL falha e o Prisma registra migration falha. Correção: recriar o banco de
  testes (`DROP DATABASE` ou container novo). Não use `migrate resolve` para "consertar".
- **Mesma migration copiada em duas branches com prefixos diferentes**: `relation "<tabela>" already exists` no
  deploy. Ao trazer a `main`, apague a cópia local e fique só com a pasta da `main`.
- **Prisma CLI sem `DATABASE_URL`** (`P1012 Environment variable not found`) em comandos que não conectam
  (`generate`, `validate`, `migrate diff` entre schemas): passe uma URL fictícia,
  `DATABASE_URL=postgresql://x:x@localhost:1/x pnpm --filter @repo/database build`.
- **Runner sem `psql`/`createdb`**: crie bancos (shadow, teste) pelo próprio Prisma:
  `echo 'CREATE DATABASE <nome>;' | pnpm --filter @repo/database exec prisma db execute --stdin --url "$DATABASE_URL"`.
- **Postgres fora de UTC**: claims com `now()` contra `timestamp` sem fuso erram por horas. Postgres sempre com
  `-c timezone=UTC` (dev, teste, CI, produção).
