# Landing com conteúdo do backend/CMS

Arquivos: `assets/lib/{site-content,secret,last-good,posts}.ts`, `assets/app/api/revalidate/route.ts`, `assets/app/api/preview/route.ts`, `assets/app/api/preview/exit/route.ts`, `assets/test/last-good.test.ts`.

O fluxo:

```
CMS (editar rascunho) ──► backend (salva versão; publicar copia rascunho → publicado)
                              │ POST /api/revalidate  x-landing-key, {tags, paths}   (rede interna, 5 s, falha não desfaz)
                              ▼
landing ── unstable_cache(tag) ──► GraphQL publishedSiteContent
   ▲  ?token=<jwt 10 min>
CMS "Prévia" ─► /api/preview ─► draftMode + cookie httpOnly ─► draftSiteContent(token)
```

## Schema compartilhado

O formato do conteúdo é um schema zod num pacote compilado (`@repo/content`): `parseSiteContent`, o tipo `SiteContent` e `DEFAULT_SITE_CONTENT`. O CMS valida ao salvar, a landing valida ao ler, e o padrão é o que a landing mostra antes da primeira publicação e quando nada mais funciona. Rascunho, publicado e histórico ficam numa tabela de versões no backend; restaurar copia uma versão para o rascunho.

## Cache com tag

`unstable_cache(fn, [chave], { tags: [SITE_CONTENT_TAG], revalidate: 300 })`:

- O backend é chamado na primeira vez e depois de cada revalidação, não a cada visita.
- A falha **lança dentro** do cache: erro nunca é guardado.
- `revalidate: 300` é o teto se a chamada de revalidação se perder.

Fetch para API REST: `fetch(url, { next: { revalidate: 300, tags: ["posts"] } })` faz o mesmo sem `unstable_cache`.

Next 16: `unstable_cache` continua funcionando; o substituto é `"use cache"` + `cacheTag()` + `cacheLife()` com `cacheComponents` ligado. Migre quando o app inteiro migrar.

## Revalidação sob demanda

`POST /api/revalidate`:

- **Segredo em header** (`x-landing-key`) comparado com `timingSafeEqual` (tamanhos diferentes saem antes, porque `timingSafeEqual` lança). Em produção sem a env, nada passa; em dev há um valor fixo.
- **Corpo** `{ "tags": [...], "paths": [...] }`. Tags de uma lista fechada; caminhos só internos. Os caminhos são os da rota interna, com o segmento `[locale]` (inclusive o idioma padrão: `/pt-BR/blog/x`), porque o middleware reescreve antes do roteamento.
- **Do lado do backend**: chama pela rede interna do compose (`http://landing:3000`), timeout de 5 s, e a falha **não** desfaz a publicação (loga; o teto do cache cobre). Muitas páginas ou retentativa necessária: vira job na fila (skill `postgres-jobs-webhooks`).
- Webhook vindo de terceiro (não do seu backend): assinatura HMAC sobre `timestamp.corpo` com tolerância de 5 minutos, também na skill `postgres-jobs-webhooks`.
- Next 16: `revalidateTag(tag)` com um argumento foi descontinuado; use `revalidateTag(tag, { expire: 0 })` para expirar na hora.

Teste (vitest, `vi.mock("next/cache")`): com a chave certa chama `revalidateTag`; sem chave ou com a errada, 403 e nada revalidado.

## Prévia com draft mode

- O CMS pede ao backend um token de prévia: JWT de 10 minutos, só para quem edita, com finalidade própria (não é o token de sessão).
- Abre `https://<landing>/api/preview?token=...&path=/precos`. A rota liga `draftMode()`, grava o token num cookie `httpOnly`, `sameSite: "lax"`, `secure` em produção, `maxAge` igual à vida do token, e redireciona **só para caminho interno** (`//outro.site` vira open redirect).
- Com draft mode ligado, `getSiteContent()` busca o rascunho sem cache, passando o token; o backend valida. Token vencido: mostra o publicado com `preview: "expired"` e um banner "Prévia expirada".
- Banner de prévia sempre visível, com link para `/api/preview/exit`.
- `getSiteContent` é envolvida em `cache()` do React: a página e o `generateMetadata` fazem uma chamada só por requisição.

## Página que lê o CMS: estática ou dinâmica?

`draftMode()` sozinho **não** tira a rota do pré-render no Next 15. O build renderiza a página uma vez, sem backend, cai no `DEFAULT_SITE_CONTENT` e congela isso no HTML estático. Duas saídas:

1. **`export const dynamic = "force-dynamic"`** na página que lê o CMS. Cada requisição renderiza, mas o conteúdo vem do data cache (`unstable_cache`), então o backend continua sendo chamado só após revalidação. O `next build` nunca precisa do backend. É a saída mais simples para landing de uma página.
2. **ISR** (estática com `revalidate`) com o backend disponível no build. Mais rápida, mas o build depende da API.

Página `force-dynamic` não gera `.html` no build: o teste do HTML pré-renderizado não a cobre. Cubra com um smoke depois do deploy (`curl -s <url> | grep "<h1"` conferindo o título publicado).

## Última resposta boa

Sintoma clássico: `/blog` responde 500 logo depois de um `revalidatePath` com a API fora. A revalidação sob demanda refaz a página em primeiro plano na próxima requisição; o erro do fetch sobe no render; o Next não serve a versão antiga nem usa o `error.tsx`. Só a revalidação por tempo, em segundo plano, preserva a anterior.

Regra: **o erro da API não sobe no render.** `withLastGood(key, run, fallback, { strict })`:

- sucesso: guarda (por processo, LRU de 500) e devolve;
- falha com resposta anterior da mesma `key`: devolve a anterior;
- falha sem anterior: `fallback` (lista vazia, estado vazio);
- `strict` (página de um item, como o post): sem anterior, sobe o erro em produção. Um post nunca visto vira 500 (tentado de novo na próxima visita) em vez de um 404 que o ISR guardaria. No `next build` nunca sobe: API fora não quebra o build.

`key` identifica a chamada inteira (`posts:pt-BR:page=2`), não só o recurso. A memória é por processo: some no deploy e não é compartilhada entre réplicas; é rede de proteção, não cache.

Verifique de verdade com uma API falsa: webhook com a API no ar, derrube a API, webhook de novo. A página, o RSS e o sitemap seguem 200 com o conteúdo.
