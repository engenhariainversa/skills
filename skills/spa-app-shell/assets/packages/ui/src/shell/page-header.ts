/**
 * Cabeçalho da página: o que a página declara uma vez e o shell mostra na navbar (topbar).
 * Sem 'use client': a página (componente de servidor) usa o mesmo objeto para a `<PageBar>` e para
 * a `metadata` da rota, e o título da aba do navegador fica igual ao da navbar.
 *
 *   const header = { title: 'Usuários', description: 'Contas da plataforma: ative, desative, ajuste papéis.' };
 *   export const metadata = pageMetadata(header);
 *   ...
 *   <PageBar {...header}><Button>Novo usuário</Button></PageBar>
 */

export type Crumb = { label: string; href?: string };

export interface PageHeader {
  /** Título da página (na navbar, como o único `<h1>`; na aba do navegador, pelo template do layout). */
  title: string;
  /** Uma frase curta. Na navbar em texto menor e cor secundária; some em telas estreitas. */
  description?: string;
  /** Páginas acima desta, da mais alta para a mais próxima. Em detalhe: `[{ label: 'Usuários', href: '/usuarios' }]`. */
  parents?: Crumb[];
}

/** `metadata` / `generateMetadata` da rota a partir do cabeçalho: mesmo título, mesma descrição. */
export function pageMetadata({ title, description }: PageHeader): { title: string; description?: string } {
  return description ? { title, description } : { title };
}

/** `document.title` fora do Next (Vite, Electron): o mesmo template que o layout usa na `metadata`. */
export function formatDocumentTitle(title: string, template = '%s'): string {
  return template.replace('%s', title);
}
