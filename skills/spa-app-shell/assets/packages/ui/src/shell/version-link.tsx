import type { ReactNode } from 'react';
import { cn } from '@repo/ui/lib/utils';

/**
 * "Versão mobile" / "Versão desktop": a saída de emergência de quem caiu na versão errada.
 *
 * É um <a> de verdade, nunca `next/link`: navegação do router no cliente não passa pelo nginx, e
 * é o nginx quem lê `?versao=`, grava o cookie e redireciona para o outro host. O href só com a
 * query mantém o caminho atual; o proxy traduz para o caminho equivalente do outro lado.
 *
 * No app do m. (Expo web) o equivalente é `window.location.assign('?versao=desktop')`.
 */
export function VersionLink({
  to,
  className,
  children,
}: {
  to: 'mobile' | 'desktop';
  className?: string;
  children?: ReactNode;
}) {
  return (
    <a href={`?versao=${to}`} className={cn('text-sm text-muted-foreground underline-offset-4 hover:underline', className)}>
      {children ?? (to === 'mobile' ? 'Versão mobile' : 'Versão desktop')}
    </a>
  );
}
