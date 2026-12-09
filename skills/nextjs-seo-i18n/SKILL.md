---
name: nextjs-seo-i18n
description: SEO, GEO (buscadores e respostas de IA), i18n e analytics com consentimento para sites, landings e blogs em Next.js App Router - canonical, hreflang com x-default, OG por rota, JSON-LD num único @graph, sitemap por idioma com lastmod real, robots com crawlers de IA, RSS, llms.txt, teste do HTML pré-renderizado; i18n com next-intl em catálogos por área com teste de paridade; analytics só depois do consentimento (LGPD) com caminho anonimizado; landing editável pelo CMS com revalidação sob demanda, draft mode e "última resposta boa" com a API fora. Use sempre que o usuário falar em "SEO", "sitemap", "robots.txt", "JSON-LD", "schema.org", "hreflang", "Open Graph", "llms.txt", "GEO", "aparecer no ChatGPT/Perplexity", "i18n", "tradução", "multi-idioma", "next-intl", "analytics", "GA4", "aviso de cookies", "LGPD", "landing editável", "preview", "ISR", "revalidate", "RSS", ou ao criar a primeira página pública de um projeto.
---

# SEO, i18n e analytics para Next.js

Site público tem que ser lido inteiro no primeiro HTML, em todos os idiomas, com uma URL por idioma, sem medir ninguém que não aceitou e sem cair quando a API cai. Esta skill monta isso e os testes que garantem que continua assim.

Pré-requisitos: app Next.js 15/16 App Router no monorepo (skill `monorepo-setup`), com vitest. Design system e componentes: skill `web-design-system`. Ícones e arte de compartilhamento: skill `store-assets`.

## Mapa dos assets

Os caminhos em `assets/` espelham `apps/<app>/` (exceto `assets/analytics/`, que vai para `packages/ui/src/`).

| Asset | Para quê | Detalhes |
|---|---|---|
| `next.config.ts` | plugin do next-intl, `htmlLimitedBots: /./` | `pitfalls.md` |
| `middleware.ts`, `i18n/landing/*` | rotas `[locale]` | `i18n.md` |
| `i18n/panel/*` | idioma por cookie + catálogos por área | `i18n.md` |
| `app/[locale]/{layout,page}.tsx`, `lib/seo.ts`, `lib/faq.ts` | metadata, hreflang, registro de páginas | `metadata-jsonld.md` |
| `lib/jsonld.ts`, `components/json-ld.tsx` | `@graph` com `@id` estáveis + validador | `metadata-jsonld.md` |
| `app/og.png/route.tsx` | imagem de compartilhamento | `metadata-jsonld.md` |
| `app/robots.ts`, `app/sitemap.xml/`, `app/sitemaps/[locale]/`, `app/feeds/[locale]/`, `lib/xml.ts` | robots, sitemap index, RSS | `sitemap-robots-llms.md` |
| `app/llms.txt/`, `app/llms-full.txt/`, `lib/llms.ts` | GEO | `sitemap-robots-llms.md` |
| `lib/posts.ts`, `lib/last-good.ts` | conteúdo da API sem 500 quando ela cai | `cms-landing.md` |
| `lib/site-content.ts`, `lib/secret.ts`, `app/api/{revalidate,preview}/` | landing editável pelo CMS | `cms-landing.md` |
| `analytics/*`, `lib/anonymize-path.ts` | analytics com consentimento | `analytics-consent.md` |
| `messages/*.json` | catálogo de exemplo da landing (formato que `lib/seo.ts`, `lib/llms.ts` e o teste do HTML esperam) | `i18n.md` |
| `test/*` | catálogos, HTML pré-renderizado, last-good, anonimização, orçamento do script | cada reference |

## Passo a passo

### 1. i18n

Escolha o modo por app (detalhes em `references/i18n.md`):

- **Landing/site público**: rotas `[locale]`, idioma padrão na raiz (`localePrefix: "as-needed"`). Cada idioma é uma URL indexável. Copie `i18n/landing/*` para `i18n/`, `middleware.ts` (no Next 16, `proxy.ts`) e `app/[locale]/layout.tsx`. O layout `[locale]` é o raiz: `<html lang>`, `generateStaticParams`, `setRequestLocale` e **`NextIntlClientProvider` envolvendo o `<body>`**.
- **Painel**: sem prefixo; cookie `NEXT_LOCALE` gravado no login e no seletor, senão `Accept-Language`. Copie `i18n/panel/*` para `i18n/`. Catálogos por área (`messages/<area>/<locale>.json`) mesclados no base, sem registro central; chave repetida lança.

```bash
pnpm --filter <app> add next-intl
```

Teste: `test/catalog-keys.test.ts` (paridade de chaves entre idiomas, merge sem chave repetida, toda mensagem é ICU válido). **Nada de `<`/`>` nos catálogos.**

### 2. Metadata e JSON-LD

- Toda página pública entra em `PAGES` (`lib/seo.ts`) com caminho, `updated` e `parent`. Dela saem metadata, sitemap, llms.txt e os casos do teste do HTML.
- `generateMetadata` → `pageMetadata(locale, chave, título, descrição)`: canonical absoluto, hreflang de todos os idiomas + `x-default`, OG com `pt_BR` e a imagem de `/og.png`.
- Um `<JsonLd data={graph(...)} />` por página: Organization + WebSite + WebPage sempre; BreadcrumbList fora da home; FAQPage quando o FAQ está visível; BlogPosting no post. `@id` estáveis, referências por `{ "@id" }`.
- Um `<h1>` por página, resumo direto logo abaixo, FAQ em `<details>`, tudo renderizado no servidor.

### 3. Sitemap, robots, RSS, llms.txt

- `robots.ts`: buscadores e crawlers de IA nomeados (treino, busca e a pedido do usuário), `disallow: ["/api/"]` repetido em todo grupo, sitemap absoluto. Confira o "bloquear bots de IA" do CDN desligado.
- `/sitemap.xml` é um índice com `/sitemaps/<locale>/sitemap.xml`; cada URL com hreflang e `lastmod` real (`PAGES[*].updated` e `updatedAt` da API). `revalidate = 300`.
- `/feeds/<locale>/rss.xml` anunciado em `alternates.types`.
- `/llms.txt` (índice) e `/llms-full.txt` (tudo num arquivo; em produto com API, o guia do integrador com "Regras para o agente"), gerados dos catálogos, de `PAGES` e da API.
- IndexNow (avisar os buscadores quando uma URL muda) é uma fila no backend: padrão de fila da skill `postgres-jobs-webhooks`.

### 4. Teste do HTML pré-renderizado

Copie `test/rendered-html.test.ts` para `rendered/html.test.ts` e `test/vitest.rendered.config.ts` para a raiz do app. Script `test:rendered`, rodado no CI depois do `next build`. Confere por idioma × página: texto principal sem JavaScript, um `<h1>`, title/description/canonical/hreflang/OG no `<head>` e um JSON-LD válido. Ver `references/rendered-html-test.md`.

### 5. Analytics

Escolha (ver `references/analytics-consent.md`):

- **GA4 com aviso (LGPD)**: `analytics/*` em `packages/ui/src/`. SDK só por `import()` depois do "Aceitar"; sem as `NEXT_PUBLIC_*` o aviso nem aparece; link "Cookies" reabre; recusar apaga `_ga*`; `page_view` manual com `anonymizePath` (ids → `:id`, sem query). Medição otimizada do GA4 sem "eventos do histórico".
- **Script próprio sem cookie**: < 2 KB gzip garantido por `test/bundle-size.test.ts`, hash diário do visitante no backend, sem aviso.

Atualize a política de privacidade com cada cookie e terceiro.

### 6. Conteúdo do backend/CMS (quando houver)

Ver `references/cms-landing.md`:

- Toda leitura de API na página passa por `withLastGood` (`lib/last-good.ts`). Revalidação sob demanda refaz a página em primeiro plano, e o erro vira 500 sem isso.
- Conteúdo editável: schema zod compartilhado (`@repo/content`), `unstable_cache` com tag, `POST /api/revalidate` com `x-landing-key` comparada por `timingSafeEqual`, prévia por `/api/preview?token=` (draft mode + cookie httpOnly de 10 min, redirect só interno).
- Página que lê o CMS: `force-dynamic` (o build não precisa do backend; o data cache segura a carga) ou ISR com backend no build.

### 7. `next.config.ts`

`htmlLimitedBots: /./` em todo site público (metadata no `<head>` para qualquer user agent).

## Verificação

```bash
pnpm --filter <app> test                 # catálogos, last-good, anonimização, revalidate
pnpm --filter <app> build && pnpm --filter <app> test:rendered
curl -s https://<dominio>/robots.txt
curl -s https://<dominio>/sitemap.xml | head
curl -s https://<dominio>/llms.txt | head
curl -sA "GPTBot" -o /dev/null -w "%{http_code}\n" https://<dominio>/
```

Depois do deploy: Lighthouse SEO 100, Rich Results Test sem erro na home e num post, sitemap enviado no Search Console e no Bing Webmaster.

## Pegadinhas

As genéricas estão em `references/pitfalls.md`. As que mais derrubam:

- Lighthouse sem meta description com a tag presente: `htmlLimitedBots: /./`.
- Build com `Error` vazio na pré-renderização: falta o `NextIntlClientProvider` no layout `[locale]`.
- 500 depois de revalidar com a API fora: `withLastGood`.
- `/sitemap.xml` localizado pelo middleware: `matcher` exclui caminhos com ponto.

## Próximos passos

- Fila do IndexNow, webhooks recebidos e enviados: skill `postgres-jobs-webhooks`.
- Painel com seletor de idioma no menu de perfil: skill `spa-app-shell`.
- Publicar o site com domínio e CDN: skill `docker-nginx-cloudflare-proxy`.
- Checklist de premissas do projeto (seção de site público): skill `project-baseline`.
