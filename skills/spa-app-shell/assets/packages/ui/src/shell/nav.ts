import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * O menu é DADO, não JSX: o app declara grupos de `{ href, label, icon }` num `nav.ts` e o shell
 * desenha. Dá para filtrar por papel, testar e derivar o breadcrumb sem tocar em componente.
 */
export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Só a rota exata acende o item. A raiz (`/`) é sempre exata. */
  exact?: boolean;
}

export interface NavGroup {
  /** Rótulo do grupo; sem rótulo, o grupo é só um bloco separado. */
  label?: string;
  items: NavItem[];
}

/**
 * Item que atravessa a fronteira servidor → cliente: ícone já como elemento. Um componente
 * (função) não pode ser prop de componente cliente vindo do servidor; um elemento pode.
 */
export type ClientNavItem = Omit<NavItem, 'icon'> & { icon: ReactNode };
export type ClientNavGroup = { label?: string; items: ClientNavItem[] };

type Target = Pick<NavItem, 'href' | 'exact'>;

/** A rota é o item ou, se não for exato, uma sub-rota dele. */
export function matchesPath(pathname: string, { href, exact }: Target): boolean {
  if (pathname === href) return true;
  if (exact || href === '/') return false;
  return pathname.startsWith(`${href}/`);
}

/**
 * Item ativo: entre os que casam com a rota, o mais específico (href mais longo). Assim
 * `/cobrancas/recorrentes`, com item próprio, não acende `/cobrancas` junto; e `/cobrancas/123`,
 * sem item próprio, mantém `/cobrancas` aceso.
 */
export function currentHref(pathname: string, items: readonly Target[]): string | null {
  let best: string | null = null;
  for (const item of items) {
    if (matchesPath(pathname, item) && (best === null || item.href.length > best.length)) best = item.href;
  }
  return best;
}

/** Rótulo da seção atual, para a topbar quando a página não registrou `<PageBar>`. */
export function sectionLabel(pathname: string, items: readonly Pick<NavItem, 'href' | 'label' | 'exact'>[]): string | null {
  const href = currentHref(pathname, items);
  return items.find((i) => i.href === href)?.label ?? null;
}

export function flatItems<T extends { items: readonly unknown[] }>(groups: readonly T[]): T['items'][number][] {
  return groups.flatMap((g) => g.items);
}
