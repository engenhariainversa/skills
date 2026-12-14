import type { ReactNode } from 'react';
import { SidebarInset, SidebarProvider } from '@repo/ui/components/sidebar';
import { Toaster } from '@repo/ui/components/sonner';
import type { ThemePreference } from '@repo/ui/lib/theme';
import { AppSidebar, defaultShellLabels, type ShellLabels, type ShellUser } from './app-sidebar';
import { flatItems, type ClientNavGroup, type NavGroup } from './nav';
import { PageBarProvider } from './page-bar';
import { Topbar, type TopbarLabels } from './topbar';

export interface AppShellProps {
  nav: NavGroup[];
  homeHref: string;
  appName: string;
  /** Template do `document.title`, o mesmo da `metadata.title.template` do layout. Padrão: `%s · appName`. */
  titleTemplate?: string;
  logo: ReactNode;
  user: ShellUser;
  /** Lido do cookie do shadcn no layout (servidor): primeira pintura já com a largura certa. */
  sidebarDefaultOpen: boolean;
  /** Lido do cookie de tema no layout. */
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  locales?: { value: string; label: string }[];
  locale?: string;
  onLocaleChange?: (locale: string) => Promise<void>;
  logout: () => Promise<void>;
  mobileVersionLink?: boolean;
  labels?: Partial<ShellLabels> & Partial<TopbarLabels>;
  children: ReactNode;
}

/**
 * O shell de todo painel (app, CMS, admin): sidebar recolhível à esquerda, topbar (navbar) sticky
 * com título, descrição e ações da página, conteúdo em 100% da largura. Componente de SERVIDOR: converte os ícones do
 * nav em elementos aqui, porque componente (função) não atravessa para o cliente como prop.
 */
export function AppShell({ nav, sidebarDefaultOpen, labels, titleTemplate, children, ...rest }: AppShellProps) {
  const clientNav: ClientNavGroup[] = nav.map((g) => ({
    label: g.label,
    items: g.items.map(({ icon: Icon, ...item }) => ({ ...item, icon: <Icon aria-hidden="true" /> })),
  }));
  const plainNav = flatItems(nav).map(({ href, label, exact }) => ({ href, label, exact }));
  const shellLabels = { ...defaultShellLabels, ...labels };

  return (
    <SidebarProvider defaultOpen={sidebarDefaultOpen}>
      <AppSidebar nav={clientNav} labels={shellLabels} {...rest} />
      <PageBarProvider titleTemplate={titleTemplate ?? `%s · ${rest.appName}`}>
        {/* SidebarInset é o <main>. `min-w-0` deixa o conteúdo encolher ao lado da sidebar em vez de
            empurrar a margem direita para fora da tela. Sem max-w: painel usa a largura toda. */}
        <SidebarInset className="w-full min-w-0">
          <Topbar
            nav={plainNav}
            labels={{
              moreActions: labels?.moreActions ?? 'Mais ações',
              openMenu: labels?.openMenu ?? shellLabels.expand,
            }}
          />
          <div className="w-full min-w-0 p-4 md:px-6 md:py-6">{children}</div>
        </SidebarInset>
      </PageBarProvider>
      <Toaster />
    </SidebarProvider>
  );
}
