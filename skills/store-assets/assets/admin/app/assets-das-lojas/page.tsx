import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { StoreAssets } from '@/components/store-assets';
// Troque pelo helper de sessão do admin. A regra: só o papel ADMIN vê esta página.
import { getSession } from '@/lib/session';

export const metadata: Metadata = { title: 'Assets das lojas' };

export default async function StoreAssetsPage() {
  const session = await getSession();
  // 404 em vez de 403: quem não é admin nem descobre que a página existe.
  if (!session?.roles.includes('ADMIN')) notFound();
  return <StoreAssets />;
}
