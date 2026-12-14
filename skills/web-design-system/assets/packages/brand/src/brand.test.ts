import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastTable } from './contrast';
import { renderThemeCss } from './render-css';
import brandPreset, { themeVars } from './tailwind.preset';
import { colors, defaultScheme, toKebab } from './tokens';

const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');

describe('paridade CSS <-> TS', () => {
  it('theme.css é exatamente o que tokens.ts gera (rode `pnpm --filter @repo/brand gen:css`)', () => {
    expect(css).toBe(renderThemeCss());
  });

  it('sem atributo vale o padrão (escuro); "sistema" só com data-theme explícito', () => {
    expect(defaultScheme).toBe('dark');
    expect(css).toContain(`:root,\n[data-theme='dark'],\n[data-theme='system'] {\n  color-scheme: dark;`);
    expect(css).toContain(`[data-theme='light'] {\n  color-scheme: light;`);
    expect(css).toContain(`@media (prefers-color-scheme: light) {\n  [data-theme='system'] {\n    color-scheme: light;`);
    // O seletor antigo ("sistema" = sem atributo) faria o HTML sem cookie seguir o SO, e não o padrão.
    expect(css).not.toContain(':not([data-theme])');
  });

  it('os dois esquemas têm o mesmo conjunto de tokens', () => {
    expect(Object.keys(colors.dark)).toEqual(Object.keys(colors.light));
  });

  it('todo token tem utilitário Tailwind ligado à variável', () => {
    for (const key of Object.keys(colors.light)) {
      const k = toKebab(key);
      expect(css).toContain(`--color-${k}: var(--app-${k});`);
    }
  });

  it('o preset do NativeWind expõe as mesmas variáveis', () => {
    const preset = brandPreset.theme.extend.colors;
    for (const key of Object.keys(colors.light)) {
      expect(preset[`app-${toKebab(key)}`]).toBe(`var(--app-${toKebab(key)})`);
    }
    expect(Object.keys(themeVars('dark'))).toHaveLength(Object.keys(colors.dark).length);
  });

  it('só hex #RRGGBB nos tokens (o contraste e os ícones gerados dependem disso)', () => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const value of Object.values(colors[scheme])) expect(value).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});

describe('contraste WCAG AA', () => {
  it.each(contrastTable().map((r) => [`${r.use} (${r.scheme})`, r] as const))('%s', (_, row) => {
    expect(row.ratio, `${row.fg} sobre ${row.bg}`).toBeGreaterThanOrEqual(row.min);
  });
});
