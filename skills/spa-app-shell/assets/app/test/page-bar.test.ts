import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { auditPageBars, hasH1, hasRouteTitle } from '@repo/ui/shell/page-bar-audit';

const appDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * Padrão do painel, verificado sem navegador: toda página do grupo (shell) declara <PageBar>
 * (título, descrição e ações na navbar), exporta o mesmo título para a aba (`metadata`) e nenhum
 * arquivo do conteúdo tem <h1>.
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

  it('toda página exporta metadata/generateMetadata com o título da navbar', () => {
    expect(result.withoutTitle).toEqual([]);
  });

  it('nenhum <h1> no conteúdo: o título mora na navbar', () => {
    expect(result.looseH1).toEqual([]);
  });
});

describe('detectores da auditoria', () => {
  it('acusa <h1> escrito à mão e por componente de tipografia', () => {
    expect(hasH1('<h1 className="text-2xl">Usuários</h1>')).toBe(true);
    expect(hasH1('<h1>Usuários</h1>')).toBe(true);
    expect(hasH1('<Heading as="h1">Usuários</Heading>')).toBe(true);
    expect(hasH1('<div role="heading" aria-level={1}>Usuários</div>')).toBe(true);
    expect(hasH1('<h2>Filtros</h2>')).toBe(false);
    expect(hasH1('<PageBar title="Usuários" />')).toBe(false);
    expect(hasH1('/** O conteúdo começa sem <h1>. */\n// nada de <h1> aqui\n{/* <h1>x</h1> */}')).toBe(false);
  });

  it('reconhece o título da rota', () => {
    expect(hasRouteTitle('export const metadata = pageMetadata(header);')).toBe(true);
    expect(hasRouteTitle('export async function generateMetadata({ params }) {}')).toBe(true);
    expect(hasRouteTitle('const metadata = {}')).toBe(false);
  });
});
