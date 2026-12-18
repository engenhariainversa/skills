import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@repo/ui/components/button';
import { PageBar } from '@repo/ui/shell';
import { pageMetadata, type PageHeader } from '@repo/ui/shell/page-header';

/** Cabeçalho declarado UMA vez: vai para a navbar (<PageBar>) e para a aba do navegador (metadata). */
const header = {
  title: 'Itens',
  description: 'Tudo o que foi cadastrado: busque, abra e exporte.',
} satisfies PageHeader;

export const metadata = pageMetadata(header);

/**
 * Modelo de página dentro do shell. A primeira coisa renderizada é a <PageBar>: título e descrição
 * à esquerda da navbar, ações (os filhos) à direita. O conteúdo começa direto no que interessa
 * (filtros, tabela, formulário): sem <h1>, sem título repetido, sem botão primário solto.
 */
export default async function ItensPage() {
  const itens = [{ id: '1', nome: 'Primeiro item' }]; // troque pela busca real
  return (
    <>
      <PageBar {...header}>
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
