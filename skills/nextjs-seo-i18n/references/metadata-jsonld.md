# Metadata e JSON-LD

Arquivos: `assets/lib/seo.ts`, `assets/lib/jsonld.ts`, `assets/components/json-ld.tsx`, `assets/app/[locale]/{layout,page}.tsx`, `assets/app/og.png/route.tsx`.

## Registro de páginas

`PAGES` em `lib/seo.ts` é a fonte única das páginas fixas: chave do catálogo (`meta.<chave>.title|description`), caminho sem prefixo de idioma, `updated` (dia da última mudança do texto) e `parent` (breadcrumb). Dele saem:

- a metadata de cada página (`pageMetadata`);
- o sitemap (uma URL por página × idioma, `lastmod = updated`);
- o `llms.txt`;
- os casos do teste do HTML pré-renderizado (o tipo `Record<PageKey, …>` obriga a cobrir página nova).

Mudou o texto? Atualize `updated`. `lastmod` que muda a cada build (data do deploy) ensina o buscador a ignorar o campo.

## Metadata por página

```ts
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "meta.pricing" });
  return pageMetadata(locale, "pricing", t("title"), t("description"));
}
```

`pathMetadata` entrega:

- **canonical** absoluto. O idioma padrão sem prefixo, a raiz sem barra final (o Next imprime assim).
- **hreflang** de todos os idiomas mais `x-default` apontando para o padrão. O mesmo conjunto em todas as versões: hreflang que não é recíproco é ignorado.
- **Open Graph** com `locale` em `pt_BR` (sublinhado), `alternateLocale` dos outros e a imagem 1200×630.
- **Twitter** `summary_large_image`.

O layout `[locale]` só define `metadataBase`. Título e descrição são da página, nunca herdados: duas páginas com o mesmo título competem entre si.

Conteúdo com traduções de slug diferente (post em pt-BR `/blog/como-x`, em en `/en/blog/how-x`): o backend manda `translations: [{ locale, slug }]` e `postAlternates` monta o hreflang só com as versões que existem. Não invente URL de tradução que não existe: vira 404 listado no hreflang.

## OG gerado por rota

`app/og.png/route.tsx` com `ImageResponse` e `dynamic = "force-static"`: gerada no build, sem texto a traduzir, a mesma para todas as páginas. Imagem por página (post com título na arte): `opengraph-image.tsx` no segmento da rota, que o Next liga sozinho ao `og:image`. Ícones e arte da marca: skill `store-assets`.

## JSON-LD num único `@graph`

Um `<script type="application/ld+json">` por página, com todos os nós em `@graph`, ligados por `@id`:

| Nó | `@id` | Onde |
|---|---|---|
| Organization | `<site>/#organization` | toda página |
| WebSite | `<site>/#website` | toda página |
| WebPage | `<url>#webpage` | toda página |
| BreadcrumbList | `<url>#breadcrumb` | toda página menos a home |
| FAQPage | `<url>#faq` | quando há FAQ visível |
| BlogPosting | `<url>#article` | post |

Regras:

- **`@id` estável**: o mesmo nó tem o mesmo id em todas as páginas. Os buscadores juntam os grafos; o publisher do post é a mesma Organization da home.
- **Referência por `{ "@id" }`**, não cópia do nó. O validador confere que toda referência resolve dentro do grafo.
- **Nome e descrição da Organization vêm do catálogo** (`org.description`), os mesmos no JSON-LD, no `llms.txt` e no rodapé.
- **FAQ do JSON-LD = FAQ visível**, com o mesmo texto. A resposta fica em `<details>`: o HTML a contém mesmo fechada. FAQ só no JSON-LD é spam de marcação.
- **`dateModified` real**, nunca antes de `datePublished`.
- **No HTML do servidor**, nunca por tag manager. `serializeJsonLd` escapa `<`, `>` e `&`: nenhum texto fecha a tag `<script>`.

## Validador

`validateJsonLdGraph(data)` devolve a lista de problemas (vazia = bom): `@context`, `@type` e `@id` em todo nó, `@id` sem repetição, referência quebrada, campos obrigatórios por tipo (WebPage com `isPartOf` → WebSite, BreadcrumbList com `position` 1..n e URL absoluta, BlogPosting com datas ISO e headline até 110 caracteres, FAQPage com pergunta e resposta).

Use em dois lugares:

```ts
// unitário, sobre a função que monta o grafo
expect(validateJsonLdGraph(postGraph(post))).toEqual([]);
// no teste do HTML pré-renderizado, sobre o que foi de fato para a página
```

O validador não substitui o Rich Results Test do Google. Ele pega o erro de digitação antes do deploy.

## Página com conteúdo para buscador e IA

A ordem que serve leitor e mecanismo de resposta:

1. `<h1>` único: o título.
2. Resumo direto de 2 a 3 frases logo abaixo, antes de imagem ou anúncio. É o trecho citado.
3. Sumário com âncoras.
4. Corpo começando em `<h2>`.
5. FAQ em `<details>`.
6. Autor com bio (o mesmo Person do JSON-LD).
7. Relacionados (links internos).

Tudo isso no primeiro HTML: crawler de IA não roda JavaScript. Nada de corpo em componente client que renderiza depois da hidratação, nem "ler mais" que carrega no clique.

## Core Web Vitals (p75 de visitas reais)

| Métrica | Bom | O que move |
|---|---|---|
| LCP | < 2,5 s | imagem do hero ou o `<h1>`: `<Image priority>` só nele |
| CLS | < 0,1 | imagem sem `width`/`height`, fonte, embed sem espaço reservado |
| INP | < 200 ms | JavaScript de cliente pesado |

`next/font` com `display: "swap"`, analytics depois do consentimento (e por `import()`), embed atrás de clique.
