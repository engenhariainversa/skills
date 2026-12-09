import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { auditPageBars } from '@repo/ui/shell/page-bar-audit';

const appDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * Padrão do painel, verificado sem navegador: toda página do grupo (shell) declara <PageBar>
 * (título = último crumb, ações na topbar) e nenhum arquivo do shell tem <h1> solto.
 */
describe('padrão de painel', () => {
  const result = auditPageBars({
    appDir,
    shellRoutes: 'app/(shell)',
    allowH1: {
      // 'components/empty-state.tsx': 'motivo de verdade aqui',
    },
  });

  it('acha as páginas (se der 0, o grupo de rotas mudou de nome)', () => {
    expect(result.pages.length).toBeGreaterThan(0);
  });

  it('toda página declara <PageBar>', () => {
    expect(result.withoutBar).toEqual([]);
  });

  it('nenhum <h1> solto: o título é o último crumb', () => {
    expect(result.looseH1).toEqual([]);
  });
});
