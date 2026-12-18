import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { AppShell } from '@repo/ui/shell';
import { SIDEBAR_COOKIE, sidebarDefaultOpen } from '@repo/ui/shell/sidebar-state';
import { parseTheme, THEME_COOKIE } from '@repo/ui/lib/theme';
import { setThemeAction } from '../theme-actions';
import { navFor } from './nav';

// Troque pelos do app: sessão, logout e logo.
import { getSession, logoutAction } from '@/lib/auth';
import { Logo } from '@/components/logo';

const APP_NAME = '<Nome do App>';

/** A aba do navegador mostra o título da página (o mesmo da navbar) + o nome do app. */
export const metadata: Metadata = { title: { template: `%s · ${APP_NAME}`, default: APP_NAME } };

/**
 * Toda rota logada mora no grupo `(shell)`. O layout lê os dois cookies NO SERVIDOR (sidebar e
 * tema) para o primeiro HTML já sair com a largura e as cores certas, sem pulo nem flash.
 */
export default async function ShellLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const session = await getSession(); // redireciona para /login se não houver
  return (
    <AppShell
      nav={navFor(session.role)}
      homeHref="/"
      appName={APP_NAME}
      titleTemplate={`%s · ${APP_NAME}`}
      logo={<Logo className="size-6" />}
      user={{ name: session.name, email: session.email, roleLabel: session.roleLabel }}
      sidebarDefaultOpen={sidebarDefaultOpen(jar.get(SIDEBAR_COOKIE)?.value)}
      theme={parseTheme(jar.get(THEME_COOKIE)?.value)}
      onThemeChange={setThemeAction}
      logout={logoutAction}
      // mobileVersionLink  ← ligue quando o m.<dominio> existir (references/m-subdomain.md)
    >
      {children}
    </AppShell>
  );
}
