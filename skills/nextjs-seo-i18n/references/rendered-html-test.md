# Teste do HTML pré-renderizado

Arquivos: `assets/test/rendered-html.test.ts` (vai para `apps/<landing>/rendered/html.test.ts`), `assets/test/vitest.rendered.config.ts` (vai para `apps/<landing>/vitest.rendered.config.ts`).

## Por quê

Crawler de busca e, principalmente, crawler de IA leem o primeiro HTML e não rodam JavaScript. Teste de componente com jsdom não prova nada disso: o que importa é o arquivo que o `next build` escreveu. O teste lê `.next/server/app/<locale><caminho>.html`, os mesmos bytes que o crawler recebe, e confere por idioma × página:

1. **Foi pré-renderizada** e tem `<html lang="<locale>">`. Página que sumiu do HTML costuma ser falta de `setRequestLocale` ou um `cookies()`/`headers()` perdido que a tornou dinâmica.
2. **Texto principal sem JavaScript.** Todo `<script>` sai antes da busca: o payload RSC repete o texto e mascararia um corpo que só aparece depois da hidratação.
3. **Um único `<h1>`**, com o texto esperado.
4. **Head**: `<title>`, `meta description`, canonical, um `hreflang` por idioma mais `x-default`, `og:url`, `og:image`. Procurado antes de `</head>`: com o streaming de metadata do Next 15+, a tag pode ir para o `<body>` (ver `htmlLimitedBots` em `pitfalls.md`).
5. **Um único JSON-LD**, que passa no `validateJsonLdGraph` e tem os nós esperados (Organization com a descrição do catálogo, WebSite, WebPage).

As expectativas vêm dos catálogos (`messages/<locale>.json`), não de literais: mudar o texto não quebra o teste, apagar o texto da página quebra.

`MAIN_TEXT` e `H1` são `Record<PageKey, ...>`: página nova em `PAGES` não compila sem a entrada no teste.

## Como roda

```json
// apps/<landing>/package.json
"scripts": {
  "test": "vitest run",
  "test:rendered": "vitest run --config vitest.rendered.config.ts"
}
```

O config separado inclui só `rendered/**/*.test.ts`. Sem `.next`, o teste falha com a mensagem "rodou o next build?". No CI, depois do build:

```yaml
- run: pnpm --filter <landing> build
- run: pnpm --filter <landing> test:rendered
```

O `vitest.config.ts` comum deve excluir `rendered/**`, senão o `pnpm test` falha antes do build.

## Limites

- Página `force-dynamic` (lê o CMS a cada requisição) não gera `.html`. Cubra com um smoke depois do deploy: `curl -s https://<dominio>/ | grep -c "<h1"` e o título publicado.
- O teste lê `hrefLang` (camelCase): é como o React escreve o atributo. Se uma versão do Next mudar a serialização, ajuste a regex, não remova a checagem.
- Não substitui o Lighthouse nem o Rich Results Test; pega regressão a cada PR, que eles não pegam.
