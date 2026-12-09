# CI em runner self-hosted

Quando os minutos do GitHub acabam (ou a CI precisa de mais máquina), a CI roda no mesmo servidor do deploy. Isso funciona bem com quatro cuidados: separar CI de deploy, limitar o que a CI consome, isolar jobs simultâneos entre si e trocar o cache do Actions pelo disco local.

Workflow pronto: `assets/ci.yml` (+ `assets/actions/setup/action.yml`, `assets/actionlint.yaml`, `assets/scripts/affected.mjs`; o check de migrations é o `packages/database/scripts/check-migrations.mjs` da skill `monorepo-setup`).

## Runners

| Runner | Label | Quantos | Por quê |
|---|---|---|---|
| deploy | `[self-hosted, <app>, deploy]` | 1 | nunca espera atrás de CI nem disputa com ela |
| CI | `[self-hosted, <app>-ci]` | 2-3, mesmo label | jobs de um PR em paralelo, vários PRs ao mesmo tempo |

Mesmo label no pool, não um label por job: o GitHub distribui sozinho. Registro: `scripts/runner-register.sh <owner>/<repo> <app>-ci` uma vez por runner, com `RUNNER_DIR` diferente.

### Limite de recursos: systemd slice + cgroup-parent

A CI não pode tirar CPU/RAM da produção da mesma máquina. Todos os runners rodam num slice com teto (com folga para a produção), e os containers que os jobs criam entram no mesmo slice. Passo a passo em `runner-setup.md` (*Slice dos runners*).

- `services:` → `options: --cgroup-parent=github-runners.slice --cpus 1 --memory 1g`
- `docker run` do job → as mesmas flags
- builder do buildx → `driver-opts: cgroup-parent=github-runners.slice` + `cpu-quota`/`memory`

Sem o `cgroup-parent`, o container do job nasce fora do slice: o runner fica limitado e o Postgres e o build dele não.

Alternativa: runner dentro de um Docker-in-Docker próprio (próxima seção). Isola mais (o job não enxerga os containers de produção), custa cache e disco duplicados. Se usar o Docker do host, nunca use nome de projeto compose ou container igual ao de produção: prefixe com `test-` e o `run_id`.

### Variante: runner em Docker-in-Docker

Escolha quando o job mexe com Docker (compose, `docker run`, imagens de produção) e um engano de nome poderia parar ou apagar um container de produção. Arquivos: `assets/ci-runner/{docker-compose.yml,Dockerfile,entrypoint.sh}` (vão para `infra/ci-runner/` no repo) e `assets/scripts/{assert-ci-docker.sh,ci-docker-cleanup.sh}`.

- **`dind` privilegiado com teto**: `privileged: true` (o dockerd precisa), `cpus`/`mem_limit` no serviço, storage em volume próprio. Os jobs falam com ele por `DOCKER_HOST=tcp://127.0.0.1:2375`, sem TLS e só no loopback do dind.
- **Runner em `network_mode: service:dind`**: runner e dind dividem a mesma pilha de rede. A porta que o job publica (o Postgres de `services:`, um app em `:3000`) responde em `localhost` no runner, como num runner comum. Sem isso, o `localhost` do job é o container do runner e nada responde.
- **Volume `_work` no mesmo caminho nos dois** (`/home/runner/_work`): quem resolve `-v $GITHUB_WORKSPACE:/src` é o dind, então o caminho tem que existir nele com o mesmo conteúdo. Caminho diferente monta uma pasta vazia, sem erro.
- **Serviço `prune` diário**: `docker system prune -af --filter until=168h` e `docker volume prune -af` contra o dind. Aqui pode, porque esse Docker só tem coisa da CI; no Docker do host, nunca.
- **Registro uma vez**: o `entrypoint.sh` registra com `RUNNER_TOKEN` (token de registro da API, vale 1 h) e guarda `.runner`/`.credentials` no volume `runner-state`; nos starts seguintes só copia de volta. Só aceita job depois que o `docker info` do dind responde.
- **Guarda em todo job com Docker**: primeiro passo `bash scripts/assert-ci-docker.sh`, com `PROD_CONTAINERS` (regex com os nomes da produção) e `COMPOSE_PROJECT_NAME=test-ci-<run_id>` no `env`. Se o job enxergar um container de produção, está no daemon errado (runner registrado no host, `DOCKER_HOST` perdido) e para antes de criar ou remover qualquer coisa. No fim, `if: always()`, `bash scripts/ci-docker-cleanup.sh` apaga só `test-ci-*`.

```bash
cd infra/ci-runner
RUNNER_TOKEN=$(gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token -q .token) \
  docker compose up -d --build
docker compose logs -f runner     # "Listening for Jobs"
```

Runner macOS (build de app desktop, assinatura): LaunchAgent do usuário, não serviço de sistema; receita na skill `electron-desktop-release`.

## Isolar jobs simultâneos

- **Postgres em porta aleatória**: `ports: ['5432']` e a URL montada com `${{ job.services.postgres.ports['5432'] }}`. Porta fixa colide com outro job ou com o Postgres de dev da máquina.
- **Sem `psql`/`createdb` no host**: o runner não tem cliente do Postgres. Crie bancos pela ferramenta que o projeto já tem (ex.: `echo 'CREATE DATABASE shadow;' | prisma db execute --stdin --url "$DATABASE_URL"`).
- **Nomes por run**: imagem `:ci-${{ github.run_id }}-${{ github.run_attempt }}`, container `test-<app>-<run_id>`. Limpeza num passo `if: always()`: container preso na rede do job impede o runner de removê-la.
- **Redes**: o pool padrão do Docker tem ~31 redes bridge; com stacks de vários projetos e jobs com `services:`, esgota (`all predefined address pools have been fully subnetted`). Use a rede do job (`${{ job.services.postgres.network }}`) em vez de criar outra e amplie o pool no host (`runner-setup.md`). Nunca `docker network prune` geral: apaga redes de stacks paradas de outros projetos.
- **Segredos descartáveis**: gere por run e mascare. Nenhum segredo real na CI.

  ```bash
  jwt=$(openssl rand -hex 32); echo "::add-mask::$jwt"; echo "JWT_SECRET=$jwt" >> "$GITHUB_ENV"
  ```

## Cache sem o Actions

O cache do Actions sobe e baixa pela internet da máquina: GBs por run a ~1 MB/s viram 20 minutos. No self-hosted o disco já é o cache.

- **Store do pnpm local**: `npm_config_store_dir: /srv/ci-cache/<app>/pnpm-store` no `env` do workflow, mesmo disco do `_work` (hard links). Sem `cache: pnpm` no `setup-node`.
- **`pnpm/action-setup` com `dest: ${{ runner.tool_cache }}/setup-pnpm`**: o padrão `~/setup-pnpm` é do usuário, compartilhado pelos runners; jobs começando juntos apagam o pnpm um do outro (`ENOTEMPTY`).
- **`TURBO_CACHE_DIR` fora do checkout**: o `actions/checkout` apaga o `.turbo` a cada run. Sem GC próprio: `find "$TURBO_CACHE_DIR" -type f -atime +7 -delete` no fim (`if: always()`).
- **Builder buildx persistente** (`keep-state: true`, `cleanup: false`, `gckeepstorage`): o cache de camadas mora nele. Nada de `cache-from/to: type=gha`. Cache mount de BuildKit para o cache do bundler (ex.: `.next/cache/webpack`) com `sharing=private`.
- Imagem que só vai para o Docker local: `output=type=docker,compression=uncompressed` economiza minutos de gzip.

## Forma do workflow

- **Jobs paralelos + agregador**: `checks`, `test`, `builds`, `images`, `actionlint`, e um job `ci` com `if: always()` e `needs:` de todos, que falha se algum não deu `success`. Só o `ci` é check obrigatório na proteção da branch: adicionar ou renomear jobs não mexe na proteção. O `ci` não precisa de checkout e pode rodar no runner de deploy.
- **Build só dos afetados**: `scripts/affected.mjs --base HEAD^1` (checkout com `fetch-depth: 2`; no PR, `HEAD^1` é a main). Mudança fora dos pacotes (lockfile, Dockerfile, workflows) afeta todos. Na `main`, builda tudo.
- **Sem `paths:` no `pull_request`**: job pulado por filtro não reporta, e o check obrigatório fica esperando para sempre. Pule passos dentro do job (`if:` com a saída de `affected`), nunca o workflow.
- **`concurrency` por ref** com `cancel-in-progress` só em PR.
- **Job `images`**: builda as imagens de produção, sobe o backend da imagem com Postgres vazio, espera migrations e `/health`, e testa a conf do nginx num nginx real (`test-vhost.sh` da skill `docker-nginx-cloudflare-proxy`). CI verde não prova que a imagem sobe: dependência só em `@types`, módulo não registrado no DI, `COPY` de pasta vazia, migration quebrada.
- **Check de migrations**: `MIGRATIONS_BASE_REF=origin/main node packages/database/scripts/check-migrations.mjs` (da skill `monorepo-setup`: migration da main editada ou apagada, nome, timestamp repetido, horário redondo, ordem contra a main). Se der, um `migrate diff` contra um banco shadow confere migrations ≡ schema.
- **`actionlint`** com `.github/actionlint.yaml` listando os labels dos runners; sem ele, todo `runs-on` próprio vira erro.
- **`bash script.sh`** em todo passo, nunca `./script.sh`: o bit executável se perde fácil no git e o passo falha com `Permission denied`.
- **`shell: bash` explícito** em passo com pipe: liga o `pipefail`.
- **Via pnpm, não turbo, quando o teste lê variável de ambiente**: o modo estrito de env do turbo esconde `DATABASE_URL` das tasks.

## Armadilhas

- **Falha em ~3 s sem log** (`log not found`) em todos os jobs: cobrança do Actions (pagamento recusado ou limite de gasto). Mesmo self-hosted depende da conta em dia. `gh run view <id>` (sem `--log-failed`) mostra a anotação. Nada a corrigir no código.
- **PR sem nenhum check**: conflito com a `main`. `gh pr view <n> --json mergeable` dá `CONFLICTING`. Mergeie a `main` na branch.
- **Publicação no npm por trusted publishing (OIDC)** só funciona em runner hospedado pelo GitHub (`ubuntu-latest`); só esse job fica fora do self-hosted, e os testes e o `npm pack` continuam aqui (`npm-publish.md`).
- **Runner sem a ferramenta X** (`psql`, `jq` de versão nova, `gh`): não instale no host sem a pessoa pedir; use a ferramenta do projeto ou um container.
- **Restart do Docker** (para aplicar `default-address-pools`) derruba todos os containers da máquina sem `live-restore` e corta o build em curso. Faça sem CI nem deploy rodando.
