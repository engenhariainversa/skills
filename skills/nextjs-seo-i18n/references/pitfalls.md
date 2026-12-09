# Pitfalls

Formato: **Sintoma → Causa → Regra**.

1. **Lighthouse/PageSpeed acusa "Document does not have a meta description" com a tag presente no `curl`.** → O Next 15+ transmite a metadata (título, descrição, OG) dentro do `<body>` para todo user agent fora da lista `htmlLimitedBots`; o Lighthouse procura só no `<head>` e não se identifica mais como bot. → `htmlLimitedBots: /./` no `next.config.ts` do site público: toda requisição recebe a metadata no `<head>`. O site não perde nada, a metadata vem do mesmo dado que a página já espera.

2. **`next build` para em `Error occurred prerendering page "/pt-BR"` com `Error` vazio.** → O `Link` de `createNavigation` (next-intl 4) é client e lê o idioma do `NextIntlClientProvider`; sem o provider no layout, quebra, e o build minificado esconde a mensagem ("No intl context found"). → `<NextIntlClientProvider>` envolvendo o `<body>` do `app/[locale]/layout.tsx`. Para ver a mensagem de um erro de pré-renderização, suba em dev e leia o log.

3. **A tela mostra a chave (`audit.fix.title`) em vez do texto, num idioma só.** → O texto do catálogo tem `<algo>` ou `{` solto; o ICU lê `<nome>` como tag de rich text e falha (`INVALID_MESSAGE`). → Nada de `<`/`>` nos catálogos (escreva `link rel="canonical"`) e o teste que formata toda mensagem com `createTranslator` (`catalog-keys.test.ts`).

4. **Página ISR responde 500 logo depois de um `revalidatePath`/`revalidateTag`, com a API fora.** → A revalidação sob demanda refaz a página em primeiro plano; o erro do fetch sobe no render; o Next não serve a versão anterior nem usa o `error.tsx`. → O erro não sobe no render: `withLastGood` serve a última resposta boa, senão o estado vazio. Só a página de um item, nunca vista, sobe o erro (`strict`).

5. **A landing mostra o conteúdo padrão e o backend nunca recebe a query, mesmo com `unstable_cache` e revalidação.** → `draftMode()` sozinho não tira a rota do pré-render; o build renderizou sem backend, caiu no padrão e congelou o HTML estático. → `export const dynamic = "force-dynamic"` na página que lê o CMS (o conteúdo segue vindo do data cache) ou backend disponível no build com ISR. Confira no resumo do build: a rota tem que aparecer como `ƒ (Dynamic)`.

6. **`/sitemap.xml`, `/llms.txt` ou `/feeds/pt-BR/rss.xml` dão 404 ou redirecionam para `/pt-BR/...`.** → O middleware do next-intl pegou o caminho e prefixou o idioma. → `matcher` excluindo `/api/`, `_next` e todo caminho com ponto: `["/((?!api/|_next|.*\\..*).*)"]`.

7. **Página some do HTML pré-renderizado (o teste falha em "foi pré-renderizada").** → Faltou `setRequestLocale(locale)` antes de `getTranslations`, ou algum `cookies()`/`headers()` na árvore, e a rota virou dinâmica. → `setRequestLocale` no layout e em toda página; `generateStaticParams` no layout `[locale]`.

8. **GPTBot/ClaudeBot acessam `/api/` mesmo com `Disallow: /api/`.** → O disallow estava só no grupo `*`; crawler que casa com um grupo nomeado ignora o `*`. → Repita o `disallow` em todo grupo do `robots.ts`.

9. **Crawlers de IA recebem 403 apesar do `robots.txt` liberar.** → "Block AI bots"/Bot Fight Mode do CDN responde antes do robots. → Desligue no painel do CDN e confira com `curl -A "GPTBot" -I https://<dominio>/`.

10. **GA4 conta page_view em dobro.** → `page_view` manual a cada `usePathname` mais a medição otimizada do GA4 contando mudanças de histórico. → Desligue "mudanças de página com base em eventos do histórico" na propriedade.

11. **O SDK de analytics aparece no bundle de quem não aceitou.** → `import` estático do SDK em algum arquivo do caminho do layout (às vezes só para um tipo). → SDK só por `import()` dentro do `start`; tipos com `import type`; o link "Cookies" em arquivo separado do aviso.

12. **Revalidação manda `/blog/x` e a página não atualiza.** → Com `localePrefix: "as-needed"` o caminho interno tem o segmento do idioma, também para o padrão (`/pt-BR/blog/x`). → Revalide o caminho da rota interna, ou prefira tags: todo fetch do conteúdo com a mesma tag e uma única `revalidateTag`.
