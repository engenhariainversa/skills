# Registrar um runner self-hosted para um repositório

Pré-requisitos: `gh` autenticado com permissão de admin no repo, Docker acessível pelo usuário do serviço, sudo para instalar o serviço.

`scripts/runner-register.sh` faz os passos 1 e 2 e imprime o 3 (e a pasta de deploy, se precisar) como um bloco de sudo. Os passos abaixo são o mesmo fluxo à mão.

## 1. Baixar o runner numa pasta própria

Uma pasta por runner. Use a mesma versão dos runners já instalados (`<pasta>/config.sh --version`) ou a mais recente em https://github.com/actions/runner/releases.

```bash
mkdir -p "${RUNNER_BASE:-$HOME}/actions-runner-<app>" && cd "${RUNNER_BASE:-$HOME}/actions-runner-<app>"
curl -fsSL -o runner.tar.gz https://github.com/actions/runner/releases/download/v2.337.0/actions-runner-linux-x64-2.337.0.tar.gz
tar xzf runner.tar.gz && rm runner.tar.gz
```

## 2. Registrar no repositório

O token de registro vale 1 hora e é gerado pela API; passe direto para o `config.sh` sem imprimir no terminal:

```bash
./config.sh --unattended \
  --url https://github.com/<owner>/<repo> \
  --token "$(gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token --jq .token)" \
  --name <host>-<app> --labels <label> --work _work
```

`--labels` deve bater com o `runs-on` do workflow. O nome só precisa ser único.

## 3. Instalar como serviço

O `sudo` pede senha num TTY: rode num terminal interativo (um terminal seu: local, SSH, tmux), não pelo agente nem por `!` no Claude Code. Se o `DEPLOY_DIR` for fora da área do usuário, crie a pasta no mesmo bloco, já com o dono que roda o runner, para o `git clone` e o `docker compose` do job não precisarem de sudo:

```bash
sudo install -d -o <usuario-do-servidor> -g <grupo> /opt/<projeto>
git clone https://github.com/<owner>/<repo>.git /opt/<projeto>
```

```bash
sudo ./svc.sh install <usuario-do-servidor>
sudo ./svc.sh start
sudo ./svc.sh status
```

Sem sudo, alternativa temporária: `nohup ./run.sh &` (não sobrevive a reboot).

## 4. Conferir

```bash
gh api repos/<owner>/<repo>/actions/runners --jq '.runners[] | "\(.name)\t\(.status)\t\([.labels[].name]|join(","))"'
gh run list --repo <owner>/<repo> --limit 3
```

Um job que estava `queued` é pego automaticamente assim que o runner fica `online`. Se o run já expirou, dispare de novo: `gh workflow run "<nome do workflow>" --repo <owner>/<repo>`.

## Vários runners no mesmo repo (deploy + pool de CI)

Um runner de deploy e 2-3 de CI, cada um na sua pasta, labels diferentes (`ci-selfhosted.md`):

```bash
bash scripts/runner-register.sh <owner>/<repo> <app>,deploy /srv/<app>
RUNNER_DIR=$HOME/actions-runner-<app>-ci-1 ADD_RUNNER=1 bash scripts/runner-register.sh <owner>/<repo> <app>-ci
RUNNER_DIR=$HOME/actions-runner-<app>-ci-2 ADD_RUNNER=1 bash scripts/runner-register.sh <owner>/<repo> <app>-ci
```

O script dá ao runner o nome `<host>-<pasta sem o prefixo actions-runner->`, então pastas diferentes geram nomes diferentes. Registrando à mão, o `--name` precisa ser único.

## Slice dos runners (limite de CPU/RAM)

A CI divide a máquina com a produção. Todos os runners da máquina entram num slice do systemd com teto, e os containers dos jobs entram nele com `--cgroup-parent`. Os números abaixo são para uma máquina de 8 núcleos e 32 GB: deixe folga para a produção.

```bash
sudo tee /etc/systemd/system/github-runners.slice > /dev/null <<'EOF'
[Unit]
Description=GitHub Actions runners (CI e deploy)

[Slice]
CPUQuota=600%
MemoryHigh=16G
MemoryMax=20G
EOF

# Um drop-in por serviço de runner (o nome sai de: systemctl list-units 'actions.runner.*')
for svc in $(systemctl list-units --type=service --plain --no-legend 'actions.runner.*' | awk '{print $1}'); do
  sudo mkdir -p "/etc/systemd/system/$svc.d"
  printf '[Service]\nSlice=github-runners.slice\n' | sudo tee "/etc/systemd/system/$svc.d/slice.conf" > /dev/null
done
sudo systemctl daemon-reload
sudo systemctl restart 'actions.runner.*'
systemctl status github-runners.slice --no-pager | head -20       # os runners aparecem aqui
```

Reinicie os runners sem job rodando. Runner novo registrado depois precisa do mesmo drop-in.

O `--cgroup-parent=github-runners.slice` exige o Docker com driver de cgroup do systemd (padrão em cgroup v2: `docker info | grep -i cgroup` mostra `systemd` e `2`).

## Pool de redes do Docker

Com vários jobs com `services:` e stacks de outros projetos, o pool padrão (~31 redes) esgota. Em `/etc/docker/daemon.json` (mescle com o que já existe; escolha uma faixa que não colida com a LAN nem com VPN):

```json
{ "default-address-pools": [{ "base": "10.200.0.0/16", "size": 24 }] }
```

`sudo systemctl restart docker` numa hora sem CI nem deploy: sem `live-restore`, o restart derruba e sobe todos os containers da máquina. Redes existentes mantêm as faixas delas.

## Remover

```bash
cd "${RUNNER_BASE:-$HOME}/actions-runner-<app>"
sudo ./svc.sh stop && sudo ./svc.sh uninstall
./config.sh remove --token "$(gh api -X POST repos/<owner>/<repo>/actions/runners/remove-token --jq .token)"
```
