# Arquivos grandes atrás do proxy e purge de cache da Cloudflare

Leia quando o servidor for entregar downloads grandes (instaladores, vídeos, áudio, dumps) ou quando o app precisar
tirar uma URL do cache da Cloudflare depois de mudar o conteúdo.

## Arquivos grandes: um nginx só de arquivos, atrás do proxy

O proxy repassa um prefixo (`/files/`) para um container nginx dedicado que lê do disco. Esse nginx cuida de range,
`sendfile` e cabeçalhos; o proxy só passa adiante, sem buffer.

No vhost do app, no proxy (`deploy/nginx/<app>.conf`):

```nginx
# Sem buffer: arquivos de centenas de MB passam direto, com range, sem arquivo temporário no proxy.
location /files/ {
    set $upstream_files <app>-files;          # variável: o nginx re-resolve o container
    proxy_pass http://$upstream_files:80;     # sem URI: o caminho /files/... segue igual
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

No nginx de arquivos (`image: nginx:alpine`, volume com os arquivos em `/srv`, só na rede `proxy`):

```nginx
server {
    listen 80;
    root /srv;
    sendfile on;
    tcp_nopush on;
    autoindex off;
    default_type application/octet-stream;

    location = /files/healthz { default_type text/plain; return 200 "ok\n"; }

    # Só caminho com versão: o conteúdo nunca muda (publicar recusa regravar uma versão).
    location ~ "^/files/(?<ver>\d+\.\d+\.\d+)/(?<file>[A-Za-z0-9][A-Za-z0-9._-]*)$" {
        alias /srv/$ver/$file;
        # Sem "always": o cabeçalho sai só em 2xx/3xx, e um 404 não fica guardado para sempre.
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header Content-Disposition "attachment; filename=\"$file\"" always;
        add_header X-Content-Type-Options nosniff always;
    }

    location / { return 404; }
}
```

- **Range (206)** vem de graça com arquivo estático e `sendfile`; download retomado e player de vídeo dependem
  dele. Confira: `curl -sI -H 'Range: bytes=0-99' https://<dominio>/files/1.2.3/<arquivo>` → `206`,
  `Content-Range`.
- **`immutable` só em 2xx/3xx**: `add_header` sem `always` não sai em 404. Com `always`, um 404 de um arquivo que
  ainda não subiu fica no cache da Cloudflare e do navegador por um ano.
- Arquivo que muda de conteúdo no mesmo nome (`latest.yml`, feed de update, catálogo): `Cache-Control: no-cache`
  num `location` próprio. O "último" é um redirect para o caminho com versão, nunca um arquivo sobrescrito.
- A Cloudflare só guarda na borda arquivos até um tamanho máximo (512 MB fora do Enterprise); acima disso o download
  funciona, só não fica em cache e toda requisição chega ao servidor.

## Purge de cache da Cloudflare

Quando uma resposta da API ou página fica em cache na borda e o conteúdo muda (post publicado, preço alterado), o
backend purga as URLs exatas.

- **Token só com Zone › Cache Purge** da zona: não reaproveite o token de DNS/Tunnel. `CLOUDFLARE_ZONE_ID` e
  `CLOUDFLARE_API_TOKEN` no `.env` do servidor; o token nunca vai para log.
- **Purge por URL** (`POST /zones/<zone>/purge_cache` com `{"files": [...]}`) existe em todo plano. Por tag, prefixo
  e host é Enterprise.
- **Lotes de 30 URLs** por chamada fora do Enterprise. Mande em lotes e trate 429 com nova tentativa depois.
- A Cloudflare purga a URL **exata, com query string**: liste cada variante que o cliente realmente pede
  (`/posts`, `/posts?locale=pt-BR`). O resto fica com TTL curto de borda.
- Rode fora da request do usuário (fila/job depois de gravar), com cliente falso nos testes (`CACHE_PURGE_FAKE=1`).

```ts
const PURGE_BATCH = 30; // limite por chamada fora do Enterprise

export async function purgeUrls(urls: string[], zoneId: string, token: string, fetchFn: typeof fetch = fetch) {
  for (let i = 0; i < urls.length; i += PURGE_BATCH) {
    const res = await fetchFn(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: urls.slice(i, i + PURGE_BATCH) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`purge_cache ${res.status}`); // o job tenta de novo
  }
}
```
