'use client';

import { ArrowLeft } from 'lucide-react';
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
import { formatDocumentTitle, type PageHeader } from './page-header';

export type { Crumb, PageHeader } from './page-header';

type Slots = { crumbs: HTMLElement | null; actions: HTMLElement | null };
interface PageBarContextValue extends Slots {
  setSlot: (name: keyof Slots, el: HTMLElement | null) => void;
  /** Quantas `<PageBar>` estão montadas (0 = topbar mostra a seção do nav). */
  bars: number;
  register: () => () => void;
  /** Template do `document.title` (`'%s · <Nome do App>'`), o mesmo da `metadata` do layout. */
  titleTemplate: string;
}

const PageBarContext = createContext<PageBarContextValue | null>(null);

export function usePageBarSlots(): PageBarContextValue | null {
  return useContext(PageBarContext);
}

/** Mora no shell: guarda os dois "buracos" da topbar para as páginas preencherem. */
export function PageBarProvider({ titleTemplate = '%s', children }: { titleTemplate?: string; children: ReactNode }) {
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
  const value = useMemo(
    () => ({ ...slots, setSlot, bars, register, titleTemplate }),
    [slots, setSlot, bars, register, titleTemplate],
  );
  return <PageBarContext.Provider value={value}>{children}</PageBarContext.Provider>;
}

/**
 * O cabeçalho da página, declarado num lugar só e mostrado na navbar (topbar):
 *
 *   <PageBar title="Usuários" description="Contas da plataforma: ative, desative, ajuste papéis.">
 *     <Button variant="outline">Exportar</Button>
 *     <Button>Novo usuário</Button>
 *   </PageBar>
 *
 *   <PageBar title={usuario.nome} parents={[{ label: 'Usuários', href: '/usuarios' }]}>…</PageBar>
 *
 * - Esquerda da navbar: trilha curta dos `parents` ("Usuários / Maria Silva") e o `title`, que sai
 *   como o ÚNICO `<h1>` da tela; a `description` vem embaixo, menor e em cor secundária. Abaixo de
 *   `md` a descrição some (fica como tooltip do título); abaixo de `sm` a trilha vira um botão voltar.
 * - Direita da navbar: os filhos (as ações), por portal; continuam com o estado e os handlers da página.
 * - `document.title`: o mesmo título pelo `titleTemplate` do shell. No Next, exporte também
 *   `metadata = pageMetadata(header)` na página para o HTML do servidor já sair com ele.
 *
 * É a forma declarativa do `usePageHeader({ title, description, actions })`: componente, e não hook,
 * porque a página do App Router é de servidor (hook não roda lá) e as ações precisam do portal.
 * O conteúdo da página começa direto no que interessa (filtros, tabela, formulário): sem `<h1>`,
 * sem título repetido, sem botão primário solto.
 *
 * Sem provider (teste de componente, página fora do shell) renderiza no lugar.
 */
export function PageBar({
  title,
  description,
  parents = [],
  breadcrumbLabel = 'Trilha de navegação',
  backLabel = 'Voltar',
  children,
}: PageHeader & {
  breadcrumbLabel?: string;
  backLabel?: string;
  children?: ReactNode;
}) {
  const ctx = usePageBarSlots();
  const register = ctx?.register;
  const titleTemplate = ctx?.titleTemplate;
  useEffect(() => register?.(), [register]);
  useEffect(() => {
    if (titleTemplate) document.title = formatDocumentTitle(title, titleTemplate);
  }, [title, titleTemplate]);

  const back = [...parents].reverse().find((c) => c.href);
  const heading = (
    <>
      {back?.href && (
        <Link
          href={back.href}
          aria-label={`${backLabel}: ${back.label}`}
          className="-ml-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-muted sm:hidden"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
        </Link>
      )}
      {parents.length > 0 && (
        <Breadcrumb aria-label={breadcrumbLabel} className="hidden min-w-0 shrink sm:block">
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
      <div className="flex min-w-0 flex-col justify-center" title={description}>
        <h1 className="truncate text-base leading-tight font-semibold">{title}</h1>
        {description && (
          <p className="hidden truncate text-xs leading-tight text-muted-foreground md:block">{description}</p>
        )}
      </div>
    </>
  );

  if (!ctx) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">{heading}</div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    );
  }
  return (
    <>
      {ctx.crumbs && createPortal(heading, ctx.crumbs)}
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
