import { colors, fonts, radii, toKebab, type Scheme } from './tokens';

/**
 * Monta o `theme.css` (Tailwind v4) a partir de `tokens.ts`. O arquivo gerado é versionado e o
 * teste `brand.test.ts` falha se ele estiver desatualizado: ninguém edita cor no CSS à mão.
 *
 * Camadas:
 * 1. `@theme`: fontes e raios (não mudam com o tema).
 * 2. Variáveis `--app-*` por esquema. Claro em `:root`/`[data-theme='light']`, escuro em
 *    `[data-theme='dark']`, e "sistema" = sem atributo + media query. O atributo vale em qualquer
 *    elemento, então o catálogo mostra os dois temas lado a lado.
 * 3. `@theme inline`: `--color-<token>: var(--app-<token>)`, para `bg-surface`, `text-text-muted`,
 *    `border-border-strong` trocarem com o atributo sem nenhum `dark:` nas telas.
 */
export function renderThemeCss(): string {
  const names = Object.keys(colors.light).map(toKebab);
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
[data-theme='light'] {
${block('light')}
}

[data-theme='dark'] {
${block('dark')}
}

/* "Sistema": o layout não põe data-theme e o sistema operacional decide. */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
${block('dark', '    ')}
  }
}

@theme inline {
${names.map((n) => `  --color-${n}: var(--app-${n});`).join('\n')}
}
`;
}
