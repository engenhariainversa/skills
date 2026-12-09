import { notFound } from 'next/navigation';
import { Toaster } from '@repo/ui/components/sonner';
import { Catalog } from './catalog';

export const metadata = { title: 'Catálogo de componentes' };

/** Papéis que mudam o que a interface mostra (troque pelos do app). `?role=` mostra a moldura de um deles. */
const ROLES = ['admin', 'membro'] as const;
type Role = (typeof ROLES)[number];

/**
 * Catálogo do design system: todo componente do @repo/ui nos seus estados, nos dois temas.
 * É onde a marca é conferida antes de existir tela, e onde componente novo aparece primeiro.
 * Sem backend (dados fixos), sem Storybook (uma rota do próprio app usa o mesmo CSS, fontes e
 * providers; um segundo build para manter não usa).
 *
 *   /dev/components                 claro e escuro lado a lado
 *   /dev/components?theme=dark      um tema só (screenshot, revisão de contraste)
 *   /dev/components?role=admin      dentro da moldura do papel (sidebar/topbar com o nav dele)
 *
 * Só fora de produção: `notFound()` no build de produção.
 */
export default async function DevComponentsPage({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; role?: string }>;
}) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { theme, role } = await searchParams;
  const themes = theme === 'light' || theme === 'dark' ? [theme] : (['light', 'dark'] as const);
  const frame = (ROLES as readonly string[]).includes(role ?? '') ? (role as Role) : null;

  return (
    <div className="flex w-full flex-col lg:flex-row">
      {themes.map((t) => (
        // `data-theme` vale em qualquer elemento: cada metade resolve as variáveis do seu tema.
        <section key={t} data-theme={t} className="min-w-0 flex-1 bg-background p-6 text-foreground">
          <h2 className="mb-6 text-sm font-semibold text-muted-foreground">
            {t === 'light' ? 'Tema claro' : 'Tema escuro'}
            {frame ? ` · papel ${frame}` : ''}
          </h2>
          <Catalog role={frame} />
        </section>
      ))}
      <Toaster />
    </div>
  );
}
