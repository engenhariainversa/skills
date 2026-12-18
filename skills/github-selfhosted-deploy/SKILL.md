---
name: github-selfhosted-deploy
description: Configura deploy contínuo de um app Docker no próprio servidor via GitHub Actions com runner self-hosted - push na main vai para produção com .env gerado no servidor, backup e migration antes de recriar, health check de dentro do container e pelo proxy local, smoke e rollback automático para a imagem anterior. Também monta a CI no mesmo servidor (runners de CI separados do de deploy, limitados por systemd slice, Postgres em porta aleatória, cache local). Use sempre que o usuário pedir "pipeline", "CI/CD", "deploy automático", "configurar o GitHub Actions", "runner self-hosted", "rollback", "blue-green", "CI está lenta/sem minutos", "vai ser hospedado nesse server" ou quando um repo novo precisa do mesmo fluxo de deploy que outro projeto já usa na mesma máquina.
---

# Deploy no próprio servidor com runner self-hosted

## Como funciona

O servidor de produção roda runners do GitHub Actions. Todo push na `main` vai para produção (para escolher quando sobe, a variante por tag `vX.Y.Z` está em `references/rollback-and-migrations.md`). Sem SSH e sem segredos no GitHub: o runner sai para o GitHub, e os segredos nascem e ficam no servidor.

```
checkout → .env (ensure-env) → build → backup pg_dump → migrate (container avulso) → :previous
  → up -d --wait → vhost no proxy → drift check → health (container + proxy local) → smoke
  → em falha: rollback :previous → logs → prune
```

Por que nessa ordem:

- **Build antes de tudo**: se falha, nada mudou.
- **Migration em container avulso, antes do `up`**: se falha, o app antigo segue no ar.
- **`:previous` lido do container no ar**: o build já moveu a `:latest`; o container sabe qual imagem roda.
- **`up --wait`**: espera o healthcheck de todos os serviços. Sem healthcheck num serviço, ele só espera "running".
- **Health de dentro do container** (`node -e fetch`, a imagem não tem curl) e **por `Host:` no nginx local**: host atrás do Cloudflare Access não responde de fora, e o proxy local prova nginx → app sem DNS.
- **Rollback só quando a versão nova subiu e não respondeu**. O run termina vermelho de qualquer jeito.

Pré-requisitos no repo: compose com `image: <app>-<serviço>` fixo e healthcheck em todo serviço, overlay de produção com `name:` fixo (o checkout fica em `_work/<repo>/<repo>` e o nome do projeto viria da pasta), rede do proxy (skill `docker-nginx-cloudflare-proxy`) e o vhost em `deploy/nginx/<app>.conf`.

## Pré-requisitos na máquina (uma vez)

O objetivo é um deploy novo rodar do zero sem a pessoa colar tokens nem rodar comandos, **exceto o sudo do runner**:

- [ ] `gh` autenticado com admin no repo (`gh auth status`) e usuário no grupo `docker` (`groups`).
- [ ] Se há domínio: os pré-requisitos de Cloudflare da skill `docker-nginx-cloudflare-proxy` (`scripts/cf-check.sh` de lá). Hostnames novos o agente cria pela API que a máquina já tem, sem pedir à pessoa.
- [ ] **Credenciais compartilhadas em arquivos padrão, nunca copiadas de outro projeto** (*Segredos compartilhados*). Ler o `.env` de outro repo é bloqueado pelo auto mode (*Credential Exploration*) e espalha segredo.
- [ ] Um terminal interativo para a pessoa digitar a senha do sudo. O agente não tem TTY, e registrar serviço é *Unauthorized Persistence* para o auto mode: não contorne com `sudo -S`, `nohup` permanente ou cron.
- [ ] Opcional: regra de allow para `Bash(bash *github-selfhosted-deploy/scripts/runner-register.sh*)` em `~/.claude/settings.json`.

### Segredos compartilhados

Credencial usada por vários projetos da mesma máquina fica num arquivo próprio ao lado do proxy (`$PROXY_DIR`, padrão `~/proxy`), `chmod 600`:

| Arquivo | Chaves | Quem usa |
|---|---|---|
| `$PROXY_DIR/cloudflare.env` | `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_TUNNEL_ID` | scripts `cf-*.sh` |
| `$PROXY_DIR/smtp.env` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | apps que mandam e-mail |

O app recebe pelo compose (`env_file: - path: ${PROXY_DIR:-${HOME}/proxy}/smtp.env` com `required: false`). Ver só as chaves: `sed 's/=.*/=…/' <arquivo>`.

## 1. `.env` no servidor

Copie `assets/ensure-env.sh` para `deploy/ensure-env.sh` e ajuste as listas: segredos gerados (`openssl rand -hex`), padrões não secretos, opcionais vazias, obrigatórias e recomendadas. O deploy roda o script em todo run:

- Fora do checkout (`/srv/<app>/.env`): o `actions/checkout` roda `git clean -ffdx` e apagaria um `.env` ao lado do código.
- Primeira vez: cria com `umask 077`/`chmod 600` e gera os segredos ali. Eles nunca passam pelo GitHub.
- Chave nova no código: entra no próximo deploy, sem reescrever nenhuma linha existente (backup `.bak-<data>` antes).
- Obrigatória vazia: erro com o **nome**. Recomendada vazia: `::warning::`. Nunca imprime valor.

Trocar um valor: editar o arquivo no servidor e rodar o workflow (`workflow_dispatch`).

## 2. Workflow de deploy

Copie `assets/deploy.yml` para `.github/workflows/deploy.yml` e `install-vhost.sh` (da skill `docker-nginx-cloudflare-proxy`) para `deploy/`. Ajuste o `env:` do job (fica no nível do job para todo passo de `docker compose` enxergar as mesmas variáveis):

- `STATE_DIR`/`ENV_FILE`/`COMPOSE`: pasta de estado fora do checkout e os arquivos do compose.
- `SERVICES`, `MIGRATE_SERVICE`/`MIGRATE_CMD`, `DRIFT_CMD`, `HEALTH_CHECKS` (serviço=URL de dentro do container), `PUBLIC_HOSTS`.
- `runs-on: [self-hosted, <app>, deploy]`: o runner de deploy, separado dos de CI.
- `BACKUP_BEFORE_MIGRATE`: `pg_dump` antes da migration, últimos 10 em `STATE_DIR/backups`.
- `deploy/smoke.sh` opcional: um fluxo de ponta a ponta (o que o CMS publica aparece na página).

`concurrency` com `cancel-in-progress: false`: um deploy cortado no meio deixa a stack pela metade.

Testar o rollback uma vez: *Run workflow → force_healthcheck_failure*. Regras de migration (só aditivas, sem down, drift check), restauração do backup e produção por tag: `references/rollback-and-migrations.md`. Zero downtime com duas cores: `references/blue-green.md` (`scripts/blue-green.sh`).

## 3. Runners

Runners de repositório só atendem aquele repo: um repo novo precisa do próprio runner, senão o job fica `queued` para sempre.

```bash
bash scripts/runner-register.sh <owner>/<repo> <app>,deploy /srv/<app>
```

O script sai cedo se já há runner online com o label; senão baixa o runner (mesma versão dos instalados), registra com token gerado pela API (sem passar pelo terminal) e termina com **um bloco único de sudo** para a pessoa rodar: `svc.sh install/start` e, se preciso, a pasta de estado com o dono certo. Mostre o bloco como veio, espere a pessoa avisar e confira o runner `online`. Detalhes, remoção, pool de CI, slice do systemd e pool de redes do Docker: `references/runner-setup.md`.

Se a política da sessão bloquear até o script, entregue os comandos de `references/runner-setup.md` prontos, na ordem.

## 4. CI no mesmo servidor

Quando a CI também roda ali (minutos do GitHub acabaram, ou a CI precisa de máquina): `references/ci-selfhosted.md` e `assets/ci.yml`. Em resumo: pool de 2-3 runners de CI com label próprio, todos num systemd slice com teto e os containers dos jobs com `--cgroup-parent`; Postgres em porta aleatória; store do pnpm e cache do turbo no disco, sem cache do Actions; nomes por `run_id`; jobs paralelos com um agregador `ci` (`if: always()`) como único check obrigatório; build só dos afetados; sem filtro `paths`; job `images` que sobe a imagem de produção e testa o nginx. Para isolar de vez a CI da produção, a variante com runner em Docker-in-Docker (`assets/ci-runner/`, guarda `assets/scripts/assert-ci-docker.sh`) está na mesma reference.

Publicar um package do monorepo no npm (trusted publishing, sem token: testes e `npm pack` no self-hosted, `npm publish` do tarball testado em `ubuntu-latest`): `references/npm-publish.md`, `assets/publish-npm.yml` e `assets/scripts/check-pack.mjs`.

## 5. Primeiro deploy e verificação

```bash
git push -u origin main
gh run list --repo <owner>/<repo> --limit 3          # deve sair de queued para in_progress
gh run watch --repo <owner>/<repo> --exit-status
docker ps --filter name=<app> --format '{{.Names}}\t{{.Status}}'
```

Run `queued` por mais de um minuto: runner offline ou label que não bate.

### Primeiro admin (`/setup`)

Banco novo nasce sem ninguém na equipe (nenhum seed cria admin). **Depois do primeiro deploy, abra `https://<host-do-admin>/setup` e use o `SETUP_TOKEN` do `.env` do servidor ou do log da API**:

```bash
grep '^SETUP_TOKEN=' /srv/<app>/.env | cut -d= -f2-                      # gerado pelo ensure-env
docker compose -p <app> logs backend 2>&1 | grep 'SETUP_TOKEN='        # sem ele no .env: impresso uma vez no boot
curl -s -H 'Host: api.<dominio>' http://127.0.0.1/setup/status         # { "required": true } até criar o admin
```

- O form pede o token, o nome e o e-mail (o da conta Google com que o admin vai entrar). Se `STAFF_BOOTSTRAP_EMAILS` estiver no `.env`, o e-mail precisa estar nessa lista.
- Depois do primeiro admin, `/setup` fecha para sempre (`POST /setup` responde 410) e vale o login normal da equipe: Google + código por e-mail. Os outros membros entram por convite.
- Com blue-green ou mais de uma réplica da API, o token **precisa** estar no `.env` (cada processo geraria o seu). O `ensure-env.sh` já gera.
- Não deixe para depois: enquanto o setup está pendente, quem tiver o token cria o admin. O token só sai do servidor (arquivo `chmod 600` e log local); se vazou, troque o valor no `.env` e rode o workflow antes de usar.

## Armadilhas vistas na prática

- **`.env` ao lado do código some**: o `actions/checkout` faz `git clean -ffdx`. Sempre fora do checkout.
- **Variável só num passo**: compose com `${VAR:?required}` falha no `ps`/`logs` se a variável estava só no `env` do passo de `up`. `env` no nível do job (ou `--env-file` em todo comando).
- **`--wait` passa com app quebrado**: serviço sem healthcheck. Healthcheck em todos, com `node -e "fetch(...)"` ou `net.connect` (imagem sem curl/wget).
- **Health pela URL pública atrás do Access**: responde 302 para o login. Teste de dentro do container e pelo proxy local.
- **Rollback que volta o código mas não o banco**: migration destrutiva. Só aditivas; o resto em duas entregas.
- **Migration renomeada depois de aplicada** (Prisma P3009): nunca renomeie o que já foi a um banco compartilhado.
- **Script sem bit executável** (`Permission denied` na CI): `bash script.sh` sempre.
- **Falha em 3 s sem log** em todos os jobs: cobrança do Actions, não código (`gh run view <id>` mostra a anotação).
- **Remote SSH com deploy key de outro repo**: `ssh -T git@github.com` responde com o outro repo. Use HTTPS com `gh auth setup-git`.
- **Build usa arquivos ignorados**: o `.dockerignore` exclui `.env*`; variáveis de runtime entram pelo compose, as `NEXT_PUBLIC_*` como build arg.
