import { Button } from '@repo/ui/components/button';
import { PageBar } from '@repo/ui/shell';

/** Detalhe: o pai vira link no breadcrumb e o nome do item é o título (h1). */
export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = { id, nome: `Item ${id}` }; // troque pela busca real (notFound() se não existir)
  return (
    <>
      <PageBar crumbs={[{ label: 'Itens', href: '/itens' }, { label: item.nome }]}>
        <Button variant="outline">Duplicar</Button>
        <Button type="submit" form="item-form">
          Salvar
        </Button>
      </PageBar>
      <form id="item-form" className="grid max-w-2xl gap-4">
        {/* campos; o submit está na topbar e aponta para cá por form="item-form" */}
      </form>
    </>
  );
}
