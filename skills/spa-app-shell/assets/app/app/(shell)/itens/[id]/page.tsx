import { cache } from 'react';
import { Button } from '@repo/ui/components/button';
import { PageBar } from '@repo/ui/shell';
import { pageMetadata, type PageHeader } from '@repo/ui/shell/page-header';

type Props = { params: Promise<{ id: string }> };

// `cache`: generateMetadata e a página pedem o item uma vez só por requisição.
const loadItem = cache(async (id: string) => ({ id, nome: `Item ${id}` })); // troque pela busca real (notFound() se não existir)

/** Detalhe: o título da navbar é o item; "Itens" vira a trilha (e o botão voltar em tela estreita). */
async function headerFor(id: string): Promise<PageHeader> {
  const item = await loadItem(id);
  return { title: item.nome, parents: [{ label: 'Itens', href: '/itens' }] };
}

export async function generateMetadata({ params }: Props) {
  return pageMetadata(await headerFor((await params).id));
}

export default async function ItemPage({ params }: Props) {
  const header = await headerFor((await params).id);
  return (
    <>
      <PageBar {...header}>
        <Button variant="outline">Duplicar</Button>
        <Button type="submit" form="item-form">
          Salvar
        </Button>
      </PageBar>
      <form id="item-form" className="grid max-w-2xl gap-4">
        {/* campos; o submit está na navbar e aponta para cá por form="item-form" */}
      </form>
    </>
  );
}
