import { colors, defaultScheme, fonts, radii, toKebab, type Scheme } from './tokens';

/**
 * Monta o `theme.css` (Tailwind v4) a partir de `tokens.ts`. O arquivo gerado é versionado e o
 * teste `brand.test.ts` falha se ele estiver desatualizado: ninguém edita cor no CSS à mão.
 *
 * Camadas:
 * 1. `@theme`: fontes e raios (não mudam com o tema).
 * 2. Variáveis `--app-*` por esquema. O padrão (`defaultScheme`, escuro) mora em `:root` e no seu
 *    próprio atributo; o outro só em `[data-theme='<outro>']`. "Sistema" é EXPLÍCITO:
 *    `data-theme='system'` nasce no padrão e a media query troca para o outro quando o sistema
 *    operacional pede. Sem atributo nenhum (landing estática, HTML sem cookie) vale o padrão, não o
 *    sistema. O atributo vale em qualquer elemento, então o catálogo mostra os temas lado a lado.
 * 3. `@theme inline`: `--color-<token>: var(--app-<token>)`, para `bg-surface`, `text-text-muted`,
 *    `border-border-strong` trocarem com o atributo sem nenhum `dark:` nas telas.
 */
export function renderThemeCss(): string {
  const names = Object.keys(colors.light).map(toKebab);
  const other: Scheme = defaultScheme === 'dark' ? 'light' : 'dark';
  const block = (scheme: Scheme, indent = '  ') =>
    [`${indent}color-scheme: ${scheme};`]
      .concat(Object.entries(colors[scheme]).map(([k, v]) => `${indent}--app-${toKebab(k)}: ${v.toLowerCase()};`))
      .join('\n');
  const family = (f: (typeof fonts)[keyof typeof fonts]) =>
    [f.cssVar ? `var(${f.cssVar})` : f.family, ...f.fallback].join(', ');

  return `/* GERADO por src/render-css.ts a partir de src/tokens.ts. Não edite: rode \`pnpm --filter @repo/brand gen:css\`. */

@theme {
  --font-sans: ${family(fonts.body)};
  --font-heading: ${family(fonts.heading)};
  --font-mono: ${family(fonts.mono)};
${Object.entries(radii)
  .map(([k, v]) => `  --radius-${k}: ${v}px;`)
  .join('\n')}
}

:root,
[data-theme='${defaultScheme}'],
[data-theme='system'] {
${block(defaultScheme)}
}

[data-theme='${other}'] {
${block(other)}
}

/* "Sistema": só com data-theme='system' explícito; sem atributo vale o padrão do :root. */
@media (prefers-color-scheme: ${other}) {
  [data-theme='system'] {
${block(other, '    ')}
  }
}

@theme inline {
${names.map((n) => `  --color-${n}: var(--app-${n});`).join('\n')}
}
`;
}
