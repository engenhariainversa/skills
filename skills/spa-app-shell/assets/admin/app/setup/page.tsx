import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LOGIN_PATH, setupState } from '@/lib/setup';
import { SetupForm } from './setup-form';

export const metadata: Metadata = { title: 'Primeiro acesso' };
export const dynamic = 'force-dynamic';

/**
 * Primeiro acesso: fora do grupo (shell), como o login (sem sidebar nem PageBar; o <h1> é o da
 * tela). Só existe enquanto a equipe está vazia: com o setup feito, vai para o login (o middleware
 * já faz isso; a página confere de novo no servidor).
 */
export default async function SetupPage() {
  if ((await setupState()) === 'done') redirect(LOGIN_PATH);
  return (
    <main className="grid min-h-svh place-items-center bg-background p-6">
      <div className="grid w-full max-w-sm gap-6 rounded-lg border bg-card p-6 text-card-foreground">
        <div className="grid gap-1">
          <h1 className="text-lg font-semibold">Primeiro acesso</h1>
          <p className="text-sm text-muted-foreground">
            Ninguém na equipe ainda. Crie o primeiro admin com o token de primeiro acesso: o <code>SETUP_TOKEN</code> do
            .env do servidor ou o que a API imprimiu no log ao subir. Depois, entre com o Google desse e-mail.
          </p>
        </div>
        <SetupForm />
      </div>
    </main>
  );
}
