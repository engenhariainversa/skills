import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { colors } from '@repo/brand';
import { fontClassName } from '@repo/ui/fonts';
import { parseTheme, THEME_COOKIE, themeAttribute, type ThemePreference } from '@repo/ui/lib/theme';
import './globals.css';

export const metadata: Metadata = { title: '<Nome do App>' };

async function readTheme(): Promise<ThemePreference> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

/** Barra do navegador (mobile) na cor do fundo do tema; em "sistema", uma por esquema do SO. */
export async function generateViewport(): Promise<Viewport> {
  const theme = await readTheme();
  return {
    themeColor:
      theme === 'system'
        ? [
            { media: '(prefers-color-scheme: dark)', color: colors.dark.bg },
            { media: '(prefers-color-scheme: light)', color: colors.light.bg },
          ]
        : colors[theme].bg,
  };
}

/**
 * O tema sai do cookie, lido aqui no servidor: o HTML chega com `data-theme` certo e não há flash
 * nem script inline no <head>. Sem cookie, `parseTheme` devolve o padrão (escuro). O atributo vai
 * sempre, "system" inclusive: sem ele o theme.css aplica o padrão, não o sistema operacional.
 * Ler cookie torna as rotas dinâmicas, o que um painel logado já é. Landing estática que não quer
 * isso: layout próprio sem `cookies()`; ela nasce escura pelo `:root` (ou com `data-theme="system"`
 * fixo, se deve seguir o SO).
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = await readTheme();
  return (
    <html lang="pt-BR" data-theme={themeAttribute(theme)} className={fontClassName}>
      <body>{children}</body>
    </html>
  );
}
