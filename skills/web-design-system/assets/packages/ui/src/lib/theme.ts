/**
 * Preferência de tema: claro, escuro ou sistema. Mora num cookie que o layout lê NO SERVIDOR e
 * escreve em <html data-theme>: o primeiro HTML já sai com o tema certo, sem flash e sem script
 * inline. "system" = sem atributo; a media query do theme.css decide.
 *
 * Este arquivo serve aos dois lados: constantes e `parseTheme` no servidor, `applyTheme` no cliente.
 * A gravação é a server action `setThemeAction` do app (app/theme-actions.ts).
 */
export const THEME_COOKIE = '<app>_theme';
export const THEMES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEMES)[number];

export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(value: string | null | undefined): ThemePreference {
  return (THEMES as readonly string[]).includes(value ?? '') ? (value as ThemePreference) : 'system';
}

/** Valor do atributo `data-theme` no <html>: nada para "system". */
export function themeAttribute(theme: ThemePreference): 'light' | 'dark' | undefined {
  return theme === 'system' ? undefined : theme;
}

/** Aplica na hora, antes da server action responder: a troca é instantânea mesmo com rede lenta. */
export function applyTheme(theme: ThemePreference): void {
  const attr = themeAttribute(theme);
  if (attr) document.documentElement.dataset.theme = attr;
  else delete document.documentElement.dataset.theme;
}
