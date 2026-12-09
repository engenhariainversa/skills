import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { fontClassName } from '@repo/ui/fonts';
import { parseTheme, THEME_COOKIE, themeAttribute } from '@repo/ui/lib/theme';
import './globals.css';

export const metadata: Metadata = { title: '<Nome do App>' };

/**
 * O tema sai do cookie, lido aqui no servidor: o HTML chega com `data-theme` certo e não há flash
 * nem script inline no <head>. Ler cookie torna as rotas dinâmicas, o que um painel logado já é.
 * Landing estática que não quer isso: use só o "sistema" (sem cookie) ou um layout próprio.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="pt-BR" data-theme={themeAttribute(theme)} className={fontClassName}>
      <body>{children}</body>
    </html>
  );
}
