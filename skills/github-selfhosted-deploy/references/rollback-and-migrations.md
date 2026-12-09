# Rollback, migrations e a variante por tag

## O que o rollback automático cobre

| Falhou em | O que fica no ar | Rollback |
|---|---|---|
| `.env` (obrigatória vazia) | versão antiga | não precisa |
| build | versão antiga | não precisa |
| backup / migration | versão antiga (a migration roda em container avulso) | não precisa; o banco pode ter ficado com a migration pela metade, veja abaixo |
| `up --wait` | versão nova unhealthy | sim, `:previous` |
| health (container ou proxy local) | versão nova | sim |
| smoke | versão nova | sim |
| drift check | versão nova, banco diferente do schema | não: voltar o código não corrige o banco; investigar |

O rollback marca `<imagem>:previous` como `:latest` e roda `up -d --no-build --wait` só nos serviços que tinham `:previous`. O run termina **vermelho** de qualquer jeito, para ninguém achar que a versão nova entrou.

Testar: *Actions → Deploy → Run workflow → force_healthcheck_failure*. O run sobe a versão atual, falha de propósito no health e volta. Rode isso uma vez depois de montar o pipeline: rollback nunca exercitado não funciona quando precisa.

Depois de um rollback o checkout do runner está no commit novo e os containers na imagem antiga. O próximo push (ou um `workflow_dispatch` sem a opção) reconstrói a partir do código.

## Migrations não voltam

O rollback sobe o código antigo sobre o banco **já migrado**. Por isso:

- **Só migrations aditivas** (expand/contract): acrescentar tabela, coluna nullable ou com default, índice. Remover ou renomear é feito em duas entregas: a primeira para de usar, a seguinte remove.
- **Sem migration "down"**: ninguém roda; ela dá falsa segurança.
- **Migration que quebra a versão anterior** não tem rollback pelo pipeline. A saída é uma versão nova com a correção (roll forward) ou o backup.
- **Drift check** depois do deploy (`DRIFT_CMD`, ex.: `prisma migrate diff --from-url ... --to-schema-datamodel ... --exit-code`): pega banco mexido à mão e migration editada depois de aplicada.
- **Migration nunca é renomeada depois de ir para um banco compartilhado.** Prisma vê a pasta nova como outra migration, o SQL falha (coluna já existe) e registra falha que bloqueia os deploys seguintes (P3009). Renomeie só a da branch que ainda não foi a banco nenhum.
- **Nome gerado pela ferramenta**, nunca digitado: branches paralelas escolhem o mesmo horário redondo, o git não acusa conflito (são pastas diferentes) e a ordem de aplicação depende do nome. `scripts/check-migrations.mjs` na CI barra timestamp repetido, horário redondo e migration nova que ordena antes da última da main.

## Backup antes da migration

`BACKUP_BEFORE_MIGRATE=1` faz `pg_dump -Fc` de dentro do container do banco para `$STATE_DIR/backups/`, mantendo os últimos `BACKUP_KEEP`. Não é backup de verdade (mesmo disco, mesma máquina): é o ponto de volta para uma migration destrutiva que passou. Backup periódico e fora da máquina continua sendo outra coisa.

Restaurar (com o app parado):

```bash
docker compose ... stop api web
docker compose ... exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < /srv/<app>/backups/<arquivo>.dump
```

Migration que falhou pela metade (Prisma: P3009/P3018): leia o erro, corrija o banco à mão ou restaure o backup, e só então `migrate resolve --rolled-back <nome>`. Não use `resolve --applied` para "destravar": o banco segue sem o que a migration fazia.

## Variante: produção por tag vX.Y.Z

Para quem quer escolher **quando** vai para produção (releases, OTA de produção, app com loja). A `main` continua testada pela CI; produção sobe só com tag semver.

```yaml
on:
  push:
    tags: ['v[0-9]+.[0-9]+.[0-9]+']        # v1.2.3; v1.2.3-rc.1 e 1.2.3 não disparam
  workflow_dispatch:
    inputs:
      ref:
        description: Tag (v1.2.3) ou commit da main para publicar
        required: true
        type: string
```

No job, antes de qualquer `docker compose`:

```yaml
      - uses: actions/checkout@v4
        with:
          ref: ${{ inputs.ref }}
          fetch-depth: 0
      - name: O commit está na main
        run: |
          sha=$(git rev-parse HEAD)
          git merge-base --is-ancestor "$sha" origin/main || { echo "::error::$sha não está na main"; exit 1; }
          echo "Publicando ${{ inputs.ref || github.ref_name }} ($sha)" | tee -a "$GITHUB_STEP_SUMMARY"
```

Antes de taguear (o agente faz sozinho):

```bash
git fetch --tags origin
gh run list --workflow deploy.yml --status in_progress --limit 5    # deploy em curso? espere
git tag --list 'v*' --sort=-v:refname | head -1                       # última; use a próxima livre
git tag -a v1.2.4 -m v1.2.4 origin/main && git push origin v1.2.4
```

- Rollback por tag = `gh workflow run deploy.yml --ref main -f ref=v1.2.3`. A tag antiga sobe de novo; as regras de migration acima valem igual.
- Tag publicada não se move nem se apaga para "refazer": crie a próxima.
- Hotfix sobre uma tag: branch a partir da tag, PR para a `main`, tag nova no commit da `main`.
- O rollback automático para `:previous` continua valendo dentro do job.
- **IP de saída no resumo do run**, quando um provedor (gateway de pagamento, API parceira, SMTP) só aceita
  chamadas de IPs liberados: o deploy mostra o IP público com que o servidor sai, para quem cadastra a allowlist
  conferir antes de a primeira chamada falhar em produção. Só informa; nunca falha o deploy por isso.

  ```yaml
      - name: IP de saída
        run: echo "IP de saída do servidor: $(curl -fsS --max-time 5 https://api.ipify.org || echo desconhecido)" | tee -a "$GITHUB_STEP_SUMMARY"
  ```
