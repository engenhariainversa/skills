'use client';

import Link from 'next/link';
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@repo/ui/components/breadcrumb';

export type Crumb = { label: string; href?: string };

type Slots = { crumbs: HTMLElement | null; actions: HTMLElement | null };
interface PageBarContextValue extends Slots {
  setSlot: (name: keyof Slots, el: HTMLElement | null) => void;
  /** Quantas `<PageBar>` estão montadas (0 = topbar mostra a seção do nav). */
  bars: number;
  register: () => () => void;
}

const PageBarContext = createContext<PageBarContextValue | null>(null);

export function usePageBarSlots(): PageBarContextValue | null {
  return useContext(PageBarContext);
}

/** Mora no shell: guarda os dois "buracos" da topbar para as páginas preencherem. */
export function PageBarProvider({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Slots>({ crumbs: null, actions: null });
  const [bars, setBars] = useState(0);
  const setSlot = useCallback(
    (name: keyof Slots, el: HTMLElement | null) => setSlots((s) => (s[name] === el ? s : { ...s, [name]: el })),
    [],
  );
  const register = useCallback(() => {
    setBars((n) => n + 1);
    return () => setBars((n) => n - 1);
  }, []);
  const value = useMemo(() => ({ ...slots, setSlot, bars, register }), [slots, setSlot, bars, register]);
  return <PageBarContext.Provider value={value}>{children}</PageBarContext.Provider>;
}

/**
 * Como uma página diz onde está e o que dá para fazer nela:
 *
 *   <PageBar crumbs={[{ label: 'Clientes', href: '/clientes' }, { label: cliente.nome }]}>
 *     <Button>Nova cobrança</Button>
 *   </PageBar>
 *
 * O último crumb é o título da página e sai como o ÚNICO `<h1>` da tela. Os filhos são as ações e
 * vão para a direita da topbar por portal: continuam com o estado e os handlers da página. A
 * página não repete título no corpo nem põe botão primário solto no conteúdo.
 *
 * Sem provider (teste de componente, página fora do shell) renderiza no lugar.
 */
export function PageBar({
  crumbs,
  breadcrumbLabel = 'Trilha de navegação',
  children,
}: {
  crumbs: Crumb[];
  breadcrumbLabel?: string;
  children?: ReactNode;
}) {
  const ctx = usePageBarSlots();
  const register = ctx?.register;
  useEffect(() => register?.(), [register]);

  const parents = crumbs.slice(0, -1);
  const current = crumbs[crumbs.length - 1];
  const trail = (
    <>
      {parents.length > 0 && (
        <Breadcrumb aria-label={breadcrumbLabel} className="hidden min-w-0 sm:block">
          <BreadcrumbList className="flex-nowrap">
            {parents.map((c, i) => (
              <Fragment key={`${c.label}-${i}`}>
                <BreadcrumbItem className="min-w-0">
                  {c.href ? (
                    <BreadcrumbLink asChild>
                      <Link href={c.href} className="truncate">
                        {c.label}
                      </Link>
                    </BreadcrumbLink>
                  ) : (
                    <span className="truncate">{c.label}</span>
                  )}
                </BreadcrumbItem>
                <BreadcrumbSeparator />
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}
      {current && <h1 className="min-w-0 truncate text-base font-semibold">{current.label}</h1>}
    </>
  );

  if (!ctx) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">{trail}</div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    );
  }
  return (
    <>
      {ctx.crumbs && createPortal(trail, ctx.crumbs)}
      {children && <PageActions>{children}</PageActions>}
    </>
  );
}

/**
 * Mais ações para a topbar, vindas de um componente mais fundo da página (o submit de um
 * formulário que mora na barra usa `<Button type="submit" form="<id>">`). Grupos em ordem de `order`.
 */
export function PageActions({ order = 0, children }: { order?: number; children: ReactNode }) {
  const ctx = usePageBarSlots();
  if (!ctx?.actions) return null;
  return createPortal(
    <div data-bar-group="" className="flex items-center gap-2 *:shrink-0" style={{ order }}>
      {children}
    </div>,
    ctx.actions,
  );
}
