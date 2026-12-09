import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@repo/ui/components/button';
import { PageBar } from '@repo/ui/shell';

/**
 * Modelo de página dentro do shell. A primeira coisa renderizada é a <PageBar>: o último crumb é
 * o título (vira o <h1> na topbar) e os filhos são as ações (vão para a direita da topbar). O corpo
 * começa direto no conteúdo: sem título repetido, sem botão primário solto.
 */
export default async function ItensPage() {
  const itens = [{ id: '1', nome: 'Primeiro item' }]; // troque pela busca real
  return (
    <>
      <PageBar crumbs={[{ label: 'Itens' }]}>
        <Button variant="outline">Exportar</Button>
        <Button asChild>
          <Link href="/itens/novo">
            <Plus aria-hidden="true" /> Novo item
          </Link>
        </Button>
      </PageBar>
      <ul className="divide-y rounded-lg border bg-card">
        {itens.map((item) => (
          <li key={item.id}>
            <Link href={`/itens/${item.id}`} className="block px-4 py-3 hover:bg-muted">
              {item.nome}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
