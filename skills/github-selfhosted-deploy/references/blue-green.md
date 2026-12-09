# Variante: blue/green atrás do nginx do proxy

O padrão (`assets/deploy.yml`) recria os containers no lugar e volta para `:previous` se a versão nova não responder. Entre o `up` e o health há alguns segundos em que o app reinicia. Blue/green elimina essa janela: a versão nova sobe **ao lado** da antiga e o proxy só troca quando ela está saudável.

Use quando segundos de 502 no deploy importam (app com uploads longos, WebSocket, checkout). Para a maioria dos apps o padrão basta: é mais simples e cobre o rollback.

## Como funciona

```
cor ativa (blue) ──── proxy-nginx ──── visitantes
cor inativa (green): build → healthy? → vhost aponta para green → nginx -t → reload → 30 s → para blue
```

- Dois serviços no compose, `app-blue` e `app-green`, com a mesma config (âncora YAML) e `container_name` `<app>-blue` / `<app>-green`.
- O vhost é um **template** versionado (`deploy/nginx/<app>.conf.tmpl`) com `__APP_HOST__` no lugar do container. O script renderiza para a cor alvo.
- A cor ativa é lida do **vhost no ar** (o que de fato serve tráfego), depois do arquivo de estado, por último do `docker ps`.
- Falha antes da troca (build, health, `nginx -t`) não toca a cor antiga.
- A cor antiga é **parada, não removida**: `--rollback` é um `docker start` + troca do vhost.

Script genérico: `scripts/blue-green.sh` (copie para `deploy/blue-green.sh`). Aceita `--rollback` e `DRY_RUN=1`.

## Compose

```yaml
x-app: &app
  build: { context: ., target: app }
  image: <app>-app
  restart: unless-stopped
  env_file: ${ENV_FILE:?required}
  depends_on:
    db: { condition: service_healthy }
  volumes:
    - uploads:/data/uploads        # volume nomeado: as duas cores veem os mesmos arquivos
  healthcheck:
    test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
    interval: 10s
    timeout: 5s
    retries: 5
    start_period: 20s

services:
  app-blue:
    <<: *app
    container_name: <app>-blue
    networks: [default, proxy]
  app-green:
    <<: *app
    container_name: <app>-green
    networks: [default, proxy]
```

Tudo que o app grava em disco vai para volume **compartilhado** entre as cores. Volume por cor perde os uploads na troca.

## Template do vhost

```nginx
server {
    listen 80;
    server_name <dominio>;
    # resolver + variável: o nginx sobe mesmo com o container parado e re-resolve o IP
    resolver 127.0.0.11 valid=10s ipv6=off;
    set $upstream_<app> __APP_HOST__;
    location / {
        proxy_pass http://$upstream_<app>:3000;
        # resto igual ao site.conf.template da skill docker-nginx-cloudflare-proxy
    }
}
```

A linha `set $upstream_<app> <app>-blue;` é o que o script lê para saber a cor ativa. Mantenha-a numa linha só, sem comentário na mesma linha.

## Workflow

O passo de deploy vira uma chamada:

```yaml
      - name: Blue/green
        env:
          APP: <app>
          PROXY_CONF: /srv/proxy/nginx/conf.d/<app>.conf
          STATE_DIR: /srv/<app>/blue-green      # fora do checkout
          COMPOSE_ARGS: --env-file /srv/<app>/.env -f docker-compose.yml -f docker-compose.prod.yml
        run: bash deploy/blue-green.sh
```

Migrations continuam **antes**, em container avulso (`compose run --rm`), e precisam ser compatíveis com as duas cores ao mesmo tempo: é a regra de expand/contract de `rollback-and-migrations.md`, só que obrigatória, porque durante 30 s as duas versões atendem.

Rollback manual: `workflow_dispatch` com um input `rollback: true` que chama `bash deploy/blue-green.sh --rollback`.

## Primeiro deploy

Antes da primeira troca não há cor ativa (`none`): o script sobe `blue`, renderiza o vhost e não aposenta nada. Se havia um container único antigo (`<app>`), pare-o à mão depois de conferir que `blue` responde.

## Armadilhas

- **Vhost com host literal no `proxy_pass`** (`proxy_pass http://<app>-blue:3000`): o nginx resolve uma vez no load e falha o `nginx -t` com a cor parada. Sempre variável + `resolver`.
- **Rascunho do vhost em `conf.d/`**: o `include conf.d/*.conf` carrega `<app>.conf.new` ou `.bak` se terminarem em `.conf`. O script guarda os dois em `STATE_DIR`.
- **Healthcheck ausente**: `wait_healthy` não sabe se a cor subiu e aborta. Todo serviço com healthcheck.
- **Cor sobrando de um run cortado**: o script para a cor que não é a do vhost antes de qualquer build.
