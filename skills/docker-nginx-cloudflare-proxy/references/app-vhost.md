# Vhost do app: regras e porquês

O vhost de um app mora **no repo do app** (`deploy/nginx/<app>.conf`), não só no servidor. O deploy instala; a CI testa num nginx real. Assim a conf tem histórico, revisão em PR e teste antes de chegar ao proxy que serve todos os sites da máquina.

## Instalação pelo deploy

`scripts/install-vhost.sh` (copie para `deploy/install-vhost.sh`):

1. `cmp` com o instalado: igual, sai sem fazer nada (deploy sem mudança de conf não recarrega o nginx).
2. Backup do instalado **fora** do `conf.d` (o `include conf.d/*.conf` carregaria um `.bak.conf`).
3. Copia, `nginx -t`. Falhou: restaura o anterior e sai com erro. Nada recarrega com conf quebrada.
4. `nginx -s reload`.

Também barra o vhost que usa `$connection_upgrade` num proxy sem o `00-maps.conf`, e o vhost que redefine o map que já existe.

O app sobe **antes** do vhost no deploy. Com upstream por variável isso nem é obrigatório, mas o health pelo proxy local logo depois precisa do app no ar.

## Upstream por variável + resolver do Docker

```nginx
resolver 127.0.0.11 valid=10s ipv6=off;
set $upstream_<app>_api <app>-api;
location / { proxy_pass http://$upstream_<app>_api:4000; }
```

Com host literal (`proxy_pass http://<app>-api:4000`) o nginx resolve uma vez no load: container recriado ganha IP novo e o site dá 502 até o próximo reload, e `nginx -t` falha (*host not found in upstream*) se o container não existe. Com variável, o nginx re-resolve a cada 10 s e sobe mesmo com o app parado. Um nome de variável por upstream, com o prefixo do app: variáveis `set` são por server, mas nomes únicos evitam confusão ao ler.

## IP do visitante

```nginx
proxy_set_header X-Real-IP       $http_cf_connecting_ip;
proxy_set_header X-Forwarded-For $http_cf_connecting_ip;
```

Atrás do túnel o `$remote_addr` é o cloudflared, e `$proxy_add_x_forwarded_for` anexaria esse IP. Só o `CF-Connecting-IP` é o visitante. No app, confie em **exatamente um** proxy (Express/Nest: `app.set('trust proxy', 1)`, via `TRUST_PROXY=1` no compose). Com `trust proxy true`, qualquer um forja o IP pelo header; com `false`, rate limit por IP limita o túnel inteiro.

Modo VPS com DNS proxied pela Cloudflare: mesma regra (o visitante chega pela Cloudflare). Modo sem Cloudflare: `$remote_addr` e `$proxy_add_x_forwarded_for` (`snippets/proxy.conf`).

## Nunca 502/504 da app atrás da Cloudflare

A Cloudflare troca qualquer 502/504 (e 520-527) da origem pela página de erro HTML dela: o cliente perde o corpo JSON (`code`, `requestId`, detalhe). Erro de dependência externa:

- **422** quando o provedor recusou (dados inválidos para ele);
- **503 + `Retry-After`** quando está fora ou lento.

Vale para o mapeamento de erros do app inteiro: um teste que falha se algum código mapeia para 502/504. 502 vindo do **nginx** (app fora) continua 502, e a página da Cloudflare ali é aceitável.

## `map $connection_upgrade`: uma vez por servidor

`map` é nível `http` e define variável global. Dois vhosts declarando o mesmo map quebram o `nginx -t` de todos. Ele mora em `assets/proxy/nginx/conf.d/00-maps.conf`, instalado com o proxy; os vhosts só usam `Connection $connection_upgrade`. `Connection "upgrade"` fixo funciona para WebSocket, mas força upgrade em toda requisição e desliga o keepalive com o upstream.

Maps próprios de um app (ex.: redirect por dispositivo) ficam no vhost do app, com nomes prefixados (`$<app>_...`).

## Cloudflare Access

- Painéis internos, staging, CMS e admin: atrás do Access (skill `cloudflare-tunnel-hostnames`, `cf-access-allowlist.sh`).
- **API chamada pelo app mobile, por webhooks ou por outro domínio fica fora do Access**: `fetch` de outra origem não passa pelo login. Se a API precisa ficar atrás do Access (staging), ligue `options_preflight_bypass` no app do Access: o preflight CORS (`OPTIONS`) não leva cookie e seria barrado.
- Health de host atrás do Access só de dentro do container ou pelo proxy local (`curl -H 'Host: <host>' http://127.0.0.1/`). De fora vem 302 para o login.

## SSR chama a API pela rede do compose

O servidor do Next (SSR, server actions, route handlers) chama a API por `http://<app>-api:4000`, não por `https://api.<dominio>`. Pela borda, cada render sai para a internet e volta pelo túnel (latência, limite de requisição, Access barrando, falha quando o DNS ainda não existe). Duas variáveis: `NEXT_PUBLIC_API_URL` (navegador, URL pública) e `API_INTERNAL_URL` (servidor, rede do compose). Se a API valida origem/segredo interno, mande um header de segredo nas chamadas internas.

## Redirect por dispositivo (subdomínio `m.`)

Mora no vhost do proxy, não no app. Regras, ordem de decisão e testes: skill `spa-app-shell`. O `test-vhost.sh` aceita User-Agent no `cases.tsv` para cobrir os dois sentidos.

## Teste na CI com nginx real

`scripts/test-vhost.sh` (copie para `deploy/nginx/test-vhost.sh`) sobe um nginx da mesma imagem do proxy com o vhost do repo e um stub atendendo, com o nome de cada container, em cada porta citada. Faz `nginx -t` e as verificações do `cases.tsv` (código, `Location`, User-Agent). Na CI, rode no job que já tem rede (`TEST_NETWORK=${{ job.services.postgres.network }}`) para não gastar uma rede do pool por run.

```tsv
# código	host	caminho	Location esperado	User-Agent
301	www.<dominio>	/x?a=1	https://<dominio>/x?a=1
200	<dominio>	/
200	api.<dominio>	/graphql
```

O `200` exige que a resposta tenha vindo do stub (prova que o host chega no upstream certo).
