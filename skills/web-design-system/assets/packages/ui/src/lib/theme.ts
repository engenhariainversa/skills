/**
 * Preferência de tema: escuro (padrão), claro ou sistema. Mora num cookie que o layout lê NO
 * SERVIDOR e escreve em <html data-theme>: o primeiro HTML já sai com o tema certo, sem flash e sem
 * script inline.
 *
 * Escuro é o padrão do produto: quem nunca escolheu nada (sem cookie) recebe escuro; quem quer claro
 * ou seguir o sistema operacional escolhe no menu de perfil. O `:root` do theme.css já é escuro,
 * então até HTML sem atributo nenhum (landing estática) nasce escuro.
 *
 * Pegadinha: "system" é um VALOR do atributo (`data-theme="system"`), não a ausência dele. Sem
 * atributo vale o padrão (escuro), não o sistema. Por isso `themeAttribute` nunca devolve vazio.
 *
 * Este arquivo serve aos dois lados: constantes e `parseTheme` no servidor, `applyTheme` no cliente.
 * A gravação é a server action `setThemeAction` do app (app/theme-actions.ts).
 */
export const THEME_COOKIE = '<app>_theme';
/** Na ordem em que aparecem no menu: Escuro, Claro, Sistema. */
export const THEMES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEMES)[number];

/** Igual ao `defaultScheme` de @repo/brand (é ele que vai para o `:root`). Mude os dois juntos. */
export const DEFAULT_THEME: ThemePreference = 'dark';

export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(value: string | null | undefined): ThemePreference {
  return (THEMES as readonly string[]).includes(value ?? '') ? (value as ThemePreference) : DEFAULT_THEME;
}

/** Valor do atributo `data-theme` no <html>: sempre presente, "system" inclusive (a media query do theme.css decide). */
export function themeAttribute(theme: ThemePreference): ThemePreference {
  return theme;
}

/**
 * Aplica na hora, antes da server action responder: a troca é instantânea mesmo com rede lenta.
 * Também acerta a barra do navegador (`<meta name="theme-color">`) com o `--app-bg` já resolvido
 * para o tema novo; em "sistema" vale o esquema do SO neste momento (o próximo HTML volta a ter um
 * por esquema).
 */
export function applyTheme(theme: ThemePreference): void {
  const root = document.documentElement;
  root.dataset.theme = themeAttribute(theme);
  const bg = getComputedStyle(root).getPropertyValue('--app-bg').trim();
  if (!bg) return;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.content = bg;
    meta.removeAttribute('media');
  });
}
