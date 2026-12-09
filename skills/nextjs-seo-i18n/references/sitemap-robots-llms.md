# Sitemap, robots, RSS e llms.txt

Arquivos: `assets/app/robots.ts`, `assets/app/sitemap.xml/route.ts`, `assets/app/sitemaps/[locale]/sitemap.xml/route.ts`, `assets/app/feeds/[locale]/rss.xml/route.ts`, `assets/app/llms.txt/route.ts`, `assets/app/llms-full.txt/route.ts`, `assets/lib/{xml,llms,posts}.ts`.

Todos são route handlers com `revalidate = 300` e lendo a API por `withLastGood` (ver `cms-landing.md`): a API fora não derruba sitemap nem feed.

O `matcher` do middleware exclui caminhos com ponto (`.*\..*`) e `/api/`. Sem isso o next-intl reescreve `/sitemap.xml` para `/pt-BR/sitemap.xml` e dá 404.

## robots

```
User-agent: Googlebot
User-agent: Bingbot
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: ...
Allow: /
Disallow: /api/

User-agent: *
Allow: /
Disallow: /api/

Sitemap: https://example.com/sitemap.xml
```

- **Crawlers de IA nomeados um a um.** O `*` já libera, mas a regra explícita documenta a decisão (queremos ser lidos e citados) e sobrevive a alguém que acrescente um bloqueio genérico. A lista cobre treino (`GPTBot`, `ClaudeBot`, `CCBot`, `Google-Extended`, `Applebot-Extended`), busca (`OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`) e a busca a pedido do usuário (`ChatGPT-User`, `Claude-User`, `Perplexity-User`).
- **`disallow` repetido em todo grupo.** Quem casa com um grupo nomeado ignora o `*`. Disallow só no `*` libera `/api/` para o GPTBot.
- **Quer ficar fora do treino mas na busca?** Mova `GPTBot`, `ClaudeBot`, `CCBot`, `Google-Extended` para um grupo com `disallow: "/"` e mantenha os de busca.
- **O CDN decide antes do robots.** "Block AI bots"/Bot Fight Mode da Cloudflare responde 403 a esses crawlers sem nem ler o robots. Confira que está desligado.
- `robots.txt` não é controle de acesso. Página privada se protege com auth; o `noindex` vai na metadata (`robots: { index: false }`).

## Sitemap: índice com um por idioma

```
/sitemap.xml                    → <sitemapindex> com um item por idioma
/sitemaps/pt-BR/sitemap.xml     → páginas fixas + conteúdo da API em pt-BR
/sitemaps/en/sitemap.xml        → ...
```

- Cada `<url>` leva `xhtml:link rel="alternate" hreflang` de todas as versões, ela inclusa, mais `x-default`.
- **`lastmod` real**: páginas fixas pelo `PAGES[*].updated`; conteúdo pelo `updatedAt` da API (que só muda quando o conteúdo muda). No índice, o lastmod de cada sitemap é o mais recente dele. Sem data confiável, omita o `lastmod`.
- Sem `changefreq`/`priority`: o Google ignora os dois.
- Limite do protocolo: 50 mil URLs ou 50 MB por arquivo. Passou disso, quebre por idioma e por tipo (`/sitemaps/pt-BR/posts-1.xml`).

Site de um idioma só e poucas centenas de URLs: dispense o índice e use `app/sitemap.ts` (`MetadataRoute.Sitemap`) com `export const revalidate = 300` e `alternates.languages` em cada entrada. `app/sitemap.ts` e `app/sitemap.xml/route.ts` não convivem: escolha um.

### IndexNow

Ping para Bing/Yandex (e quem consome o IndexNow) quando uma URL muda: chave pública em `/<chave>.txt` e um POST para `api.indexnow.org` com a lista de URLs. O envio é uma fila no backend, disparada no publicar, com retentativa e lote: use o padrão de fila da skill `postgres-jobs-webhooks`. A landing só serve o arquivo da chave.

## RSS

`/feeds/<locale>/rss.xml`, RSS 2.0, os 30 mais recentes, `atom:link rel="self"`, `guid` permalink, `lastBuildDate` = publicação mais recente. Anuncie no layout do blog:

```ts
alternates: { types: { "application/rss+xml": `${SITE_URL}/feeds/${locale}/rss.xml` } }
```

## llms.txt e llms-full.txt

Formato do llmstxt.org, servido como `text/plain; charset=utf-8` com cache público curto:

```md
# Nome

> Uma linha dizendo o que é.

## Guia completo

- [Tudo num arquivo](https://example.com/llms-full.txt): ...

## Português (pt-BR)

- [Título da página](https://example.com/precos): descrição da metadata.
- [Título do post](https://example.com/blog/x): primeira frase do resumo.

## Optional

- [Sitemap](https://example.com/sitemap.xml)
```

- **Gerado da mesma fonte das páginas** (catálogos, `PAGES`, API). Arquivo escrito à mão desatualiza na primeira mudança.
- **`llms-full.txt`**: tudo num arquivo só, para o agente ler de uma vez. Em produto com API pública ele é o guia do integrador, gerado da mesma fonte estruturada da página `/docs`. Abra com "Regras para o agente": use só o que está aqui, não invente rota nem campo, dinheiro em centavos inteiros (se houver), segredo vem de env, programe contra o `code` do erro, na dúvida pergunte. Depois: ambientes, autenticação e escopos, idempotência, webhooks (string assinada), erros com a tabela de códigos, limites, paginação, referência de rotas e objetos.
- **Cópia no repositório (opcional)**: quando o texto não depende de nada em tempo de execução, mantenha `docs/llms-full.md` gerado por um script e um teste que falha se a cópia estiver velha. Revisor lê o diff do texto no PR.
- Teste da rota: status 200, `Content-Type` e corpo igual à função geradora.
