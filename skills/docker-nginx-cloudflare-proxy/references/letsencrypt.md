# Modo alternativo: portas 80/443 abertas + Let's Encrypt

Só use se o servidor recebe tráfego direto (VPS, port forward funcionando, sem CGNAT). No modo Cloudflare Tunnel isto não é necessário.

Duas formas, com as mesmas regras de vhost de `app-vhost.md`:

- **nginx em container** (o compose do proxy já traz o `certbot`): script abaixo.
- **nginx do sistema na VPS** (`apt install nginx certbot python3-certbot-nginx`), apps publicando em `127.0.0.1:<porta>`: seção *VPS com certbot --nginx*.

## nginx em container

Script `novo-site.sh <dominio> <container:porta> <email>` na pasta do proxy:

```bash
#!/bin/bash
# 1) cria o server HTTP (só ACME + redirect), 2) emite o certificado, 3) ativa o HTTPS e recarrega o nginx.
set -euo pipefail
DOM=${1:?dominio}; UP=${2:?servico:porta}; EMAIL=${3:?email}
cd "$(dirname "$0")"
CONF=nginx/conf.d/$DOM.conf

cat > "$CONF" <<HTTP
server {
    listen 80;
    server_name $DOM;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://\$host\$request_uri; }
}
HTTP
docker compose up -d nginx
docker compose exec nginx nginx -s reload

if [ ! -f "certbot/conf/live/$DOM/fullchain.pem" ]; then
  docker compose run --rm certbot certonly --webroot -w /var/www/certbot \
    -d "$DOM" --email "$EMAIL" --agree-tos --no-eff-email
fi

cat >> "$CONF" <<HTTPS

server {
    listen 443 ssl;
    http2 on;
    server_name $DOM;
    ssl_certificate     /etc/letsencrypt/live/$DOM/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOM/privkey.pem;
    include snippets/ssl.conf;
    location / {
        proxy_pass http://$UP;
        include snippets/proxy.conf;
    }
}
HTTPS
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
echo "OK: https://$DOM -> $UP"
```

O serviço `certbot` do compose renova sozinho e o nginx recarrega a cada 6h para pegar o certificado novo. O `snippets/proxy.conf` usa `$connection_upgrade`: o `00-maps.conf` precisa estar no `conf.d`.

## VPS com certbot --nginx

Com o DNS **proxied** pela Cloudflare, modo SSL **Full (strict)**. O desafio HTTP-01 chega na origem pela porta 80 através da Cloudflare, então no host novo não pode haver Access, Origin Rule nem regra de WAF, e o *Always Use HTTPS* precisa deixar passar `/.well-known/acme-challenge/`.

1. Vhost do repo copiado **uma vez** para `/etc/nginx/sites-available/`, link em `sites-enabled`, `nginx -t && systemctl reload nginx`.
2. `certbot --nginx -d <dominio> -d www.<dominio>` reescreve o arquivo instalado (listeners 443, redirect HTTP→HTTPS).
3. Daí em diante o arquivo instalado é a verdade daquele host. Ajustes vão nele, à mão, e voltam para o repo como referência.

Regras que evitam derrubar o TLS:

- **Nunca copie de novo o vhost do repo sobre o instalado depois do certbot.** O arquivo do repo não tem os blocos 443: a cópia derruba o HTTPS de todos os hosts daquele arquivo. Por isso o `install-vhost.sh` (que sobrescreve) não é usado neste modo.
- **Host novo = arquivo novo** (`<app>-<host>.conf`), instalado só se ainda não existe, com o certbot rodando para ele. Arquivo já instalado nunca é sobrescrito; o script só garante o link e o `nginx -t`.
- **Certbot que falhou não se repete em laço**: o Let's Encrypt aceita 5 validações falhas por host por hora. Leia o erro, corrija (DNS, porta 80, Access, WAF) e rode de novo. Script idempotente: emitido já, só instala.
- **`map $connection_upgrade`** uma vez no servidor (`/etc/nginx/conf.d/00-maps.conf`). Confira com `grep -r connection_upgrade /etc/nginx/` antes de descomentar num vhost.
- Entre o reload e a emissão o host responde 526 (certificado inválido em Full strict); depois, 502 até o container do app existir. Os dois são esperados.
- Apps publicam só em `127.0.0.1:<porta>` (`ports: ["127.0.0.1:4000:4000"]`): o firewall não protege porta publicada pelo Docker.
