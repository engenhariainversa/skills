---
name: docker-nginx-cloudflare-proxy
description: Publica apps em containers Docker num servidor próprio (homelab, VPS, máquina em casa) com um único nginx como proxy reverso por domínio e Cloudflare Tunnel cuidando de TLS e da entrada, sem abrir portas 80/443 no roteador. O vhost de cada app é versionado no repo dele, testado na CI num nginx real e instalado pelo deploy. Use sempre que o usuário quiser "colocar o app no ar com domínio", "apontar o domínio pro servidor", "configurar nginx/proxy reverso", "hospedar aqui nesse server", "Cloudflare Tunnel/cloudflared", ou adicionar um segundo/terceiro app a um servidor que já tem esse proxy. Cobre tanto a criação do proxy do zero quanto a inclusão de um novo app nele.
---

# Proxy nginx + Cloudflare Tunnel para apps em Docker

## Modelo

```
navegador -> Cloudflare (TLS) -> tunnel -> proxy-cloudflared -> proxy-nginx:80 -> <app>:3000
```

- Um diretório central, `$PROXY_DIR` (padrão `~/proxy`), tem o `nginx` e o `cloudflared` em compose.
- Existe uma rede docker **externa** chamada `proxy`. Cada app entra nela e **não publica portas** no host. O nginx fala com o app pelo nome do container.
- Um vhost por app, sempre `listen 80`: o TLS acontece na borda da Cloudflare. Isso resolve o caso comum de operadora que bloqueia 80/443 de entrada (CGNAT, ONT sem port forward).
- O vhost é **versionado no repo do app** (`deploy/nginx/<app>.conf`), testado na CI num nginx real e instalado pelo deploy. O proxy só guarda a cópia instalada.

## Pré-requisitos (antes do primeiro deploy na máquina)

Para o agente publicar um site do começo ao fim, sem a pessoa colar token nem mexer no painel, a máquina precisa de (detalhes e motivos em `references/prerequisites.md`):

- [ ] Túnel remoto rodando no `proxy-cloudflared` (seção *Criar o proxy*).
- [ ] **Token de deploy** com Account · Cloudflare Tunnel · Edit, Zone · DNS · Edit e Zone · Zone · Read. Token só de túnel não basta: o ingress entra e o hostname não resolve.
- [ ] **`<proxy>/cloudflare.env`** (`chmod 600`, fora de repos) com `CF_ACCOUNT_ID`, `CF_API_TOKEN` e `CF_TUNNEL_ID`. Nunca procure token em `.env` de outro projeto nem abra este arquivo: os scripts leem sozinhos.
- [ ] Domínio na Cloudflare (nameservers trocados no registrador). Só a pessoa faz.
- [ ] Regras de permissão do Claude Code para `scripts/cf-*.sh`, ou a pessoa roda o `--apply` com `!`.

Conferência, só leitura:

```bash
bash scripts/cf-check.sh <zona-do-site>
```

Se o arquivo não existe ou alguma linha sai `FALHA`, pare e mostre à pessoa o item do checklist que falta. Não improvise com outra credencial.

## Primeiro: descubra o que já existe

```bash
docker network ls | grep -w proxy
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -E 'nginx|cloudflared'
ls "${PROXY_DIR:-$HOME/proxy}" 2>/dev/null
```

Se já há `proxy-nginx` rodando, pule para **Adicionar um app**. Senão, siga **Criar o proxy**.

## Criar o proxy (uma vez por servidor)

1. Crie a pasta e copie `assets/proxy/` para ela (`docker-compose.yml`, `docker-compose.tunnel.yml`, `nginx/conf.d/00-default.conf`, `nginx/conf.d/00-maps.conf`, `nginx/snippets/`).
2. Crie a rede: `docker network create proxy`.
3. No painel Cloudflare Zero Trust → Networks → Tunnels → *Create tunnel* (Cloudflared). Copie o token para `tunnel.env` na pasta do proxy:
   ```
   TUNNEL_TOKEN=eyJ...
   ```
   Nunca versione esse arquivo (`chmod 600 tunnel.env`; adicione ao `.gitignore` se a pasta for um repo).
4. Suba: `docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d`.
5. Confira: `docker logs proxy-cloudflared --tail 20` deve mostrar conexões registradas.

O `00-default.conf` responde 444 para qualquer host desconhecido, para que um domínio errado não caia no primeiro site da lista. O `00-maps.conf` define o `map $connection_upgrade` **uma vez por servidor**: declarado em dois arquivos, o `nginx -t` falha para todos os sites. Proxy antigo sem ele: `grep -r connection_upgrade <proxy>/nginx/conf.d` e copie o arquivo se não houver.

## Adicionar um app

### 1. O app entra na rede `proxy`

No repositório do app, crie `docker-compose.override.yml` a partir de `assets/app/docker-compose.override.yml`. Ele só mexe no serviço de produção: define `container_name`, zera `ports` (`!reset []`) e adiciona a rede. O serviço de dev continua com porta local.

Confira com `docker compose --profile prod config | grep -A8 '^  app:'` que `ports` sumiu e `networks` inclui `proxy`. Depois suba o app: `docker compose --profile prod up -d --build`.

### 2. Vhost no repo do app

Crie `deploy/nginx/<app>.conf` no repo do app a partir de `assets/nginx/conf.d/site.conf.template`, trocando `<dominio>`, `<app>` e as portas. Regras do template (porquês em `references/app-vhost.md`):

- **Upstream por variável + `resolver 127.0.0.11 valid=10s`**: container recriado é achado sem reload, e o `nginx -t` passa com o app parado. Host literal no `proxy_pass` dá 502 depois de cada recriação.
- **`X-Real-IP` e `X-Forwarded-For` só com `$http_cf_connecting_ip`**, e o app confiando em exatamente um proxy (`trust proxy 1`). Atrás do túnel o `$remote_addr` é o cloudflared.
- **`X-Forwarded-Proto https` fixo**: o nginx recebe HTTP do túnel, mas o usuário está em HTTPS (URLs absolutas, cookies `Secure`).
- **`Connection $connection_upgrade`** (map do `00-maps.conf`), nunca o map dentro do vhost.
- **A app nunca responde 502/504**: a Cloudflare troca pela página dela e o cliente perde o JSON do erro. Provedor recusou: 422; provedor fora: 503 + `Retry-After`.
- **SSR chama a API pela rede do compose** (`http://<app>-api:4000`), não pela URL pública.
- **API usada pelo app mobile, webhooks ou outro domínio fica fora do Access**; se precisar de Access, ligue `options_preflight_bypass`.

Copie também `scripts/install-vhost.sh` e `scripts/test-vhost.sh` para o repo (`deploy/install-vhost.sh`, `deploy/nginx/test-vhost.sh`). O deploy (skill `github-selfhosted-deploy`) roda `bash deploy/install-vhost.sh deploy/nginx/<app>.conf`: `cmp` → `nginx -t` → reload só se mudou, e restaura o anterior se o teste falhar. A CI roda `test-vhost.sh` com um `cases.tsv` de códigos e redirects esperados.

### 3. Teste e recarregue

O app sobe **antes** do vhost. Instalação manual (primeira vez, sem pipeline ainda):

```bash
PROXY_CONF_DIR=<proxy>/nginx/conf.d bash deploy/install-vhost.sh deploy/nginx/<app>.conf
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: <dominio>' -H 'X-Forwarded-Proto: https' http://127.0.0.1/
```

Um 200 aqui prova que nginx → app funciona, independente de DNS. Host atrás do Access também se testa assim (de fora vem 302 para o login).

### 4. Domínio na Cloudflare

O agente faz este passo sozinho, com a credencial que a máquina já tem (`cloudflare.env` ou o `cert.pem` da zona): não peça à pessoa para criar hostname no painel nem para colar token. Só volta para ela o que exige decisão (apagar registro legado) ou o registrador (nameservers).

1. A zona precisa estar na Cloudflare: `dig +short NS <dominio>` tem que mostrar `*.ns.cloudflare.com`. Se aparecer `domaincontrol.com` (GoDaddy), `registro.br` etc., a pessoa adiciona o site na Cloudflare e troca os nameservers no registrador. Um CNAME para `*.cfargotunnel.com` a partir de outro DNS **não** funciona.
2. Ingress do túnel (compartilhado com todos os sites da máquina): primeiro o diff, depois `--apply`. O script faz backup, confere que nenhuma regra antiga mudou, relê a config e verifica que os outros sites continuam respondendo.
   ```bash
   bash scripts/cf-tunnel-add.sh <dominio> www.<dominio>
   bash scripts/cf-tunnel-add.sh --apply <dominio> www.<dominio>
   ```
3. DNS: CNAME proxied para `<CF_TUNNEL_ID>.cfargotunnel.com`, na zona descoberta pelo próprio token.
   ```bash
   bash scripts/cf-dns.sh <dominio> www.<dominio>            # plano: ok / ajuste / legado / falta
   bash scripts/cf-dns.sh --apply <dominio> www.<dominio>
   ```
   Registro `legado` (A de estacionamento, CNAME antigo do `www`) **só sai com confirmação da pessoa**: mostre a lista e, com o ok dela, rode `--apply --confirm-delete <id1>,<id2>`. MX/TXT nunca são tocados.
4. De fora: `curl -s -o /dev/null -w '%{http_code}\n' https://<dominio>/` (`000` nos primeiros 30-60 s é propagação; `530` = hostname fora do ingress; `502` = nginx não alcança o container).

Sem o `cloudflare.env`, a alternativa é a skill **`cloudflare-tunnel-hostnames`** (`cloudflared` com `cert.pem` por zona) ou o painel: Zero Trust → Tunnels → o túnel → *Public Hostname* → `<dominio>` → **HTTP** → `proxy-nginx:80`.

## Operação

```bash
docker compose logs -f nginx            # acessos e erros
docker logs -f proxy-cloudflared        # saúde do túnel
docker compose exec nginx nginx -s reload   # após editar qualquer .conf
```

Se você precisar do modo com certificado próprio (porta 80/443 abertas, Let's Encrypt via certbot), o compose do proxy já traz o serviço `certbot`; o fluxo, e a variante de VPS com `certbot --nginx` (nunca recopiar o vhost depois do certbot, no máximo 5 validações falhas por hora), está em `references/letsencrypt.md`.

Downloads grandes (instaladores, vídeo): um nginx só de arquivos atrás do proxy, com range, `proxy_buffering off` no proxy e `immutable` só em respostas 2xx/3xx. Purge de cache da Cloudflare pelo backend: token só com Zone › Cache Purge, purge por URL exata em lotes de 30 fora do Enterprise. Ambos em `references/large-files-and-cache.md`.

## Armadilhas

- **502 depois de recriar o container**: `proxy_pass` com host literal. Variável + `resolver`.
- **`nginx -t` falha em todos os sites** depois de instalar um vhost: `map` duplicado (geralmente `$connection_upgrade`) ou `.bak.conf` dentro do `conf.d`. O `install-vhost.sh` barra os dois e restaura.
- **Rate limit por IP limitando todo mundo**: `X-Forwarded-For` com o IP do cloudflared ou `trust proxy` errado.
- **Página de erro da Cloudflare no lugar do JSON da API**: a app respondeu 502/504.
- **Preflight CORS barrado** numa API atrás do Access: falta `options_preflight_bypass`.
- **SSR lento ou falhando só em produção**: o servidor do Next chamando a URL pública.
- **Redirect para `0.0.0.0` ou porta interna** no `Location`: o app montou a URL a partir do bind; use `X-Forwarded-Host`/`X-Forwarded-Proto` ou a URL pública da config.
