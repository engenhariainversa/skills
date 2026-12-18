import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import type { SetupState } from '@repo/session/setup-gate';
import { setupMiddleware } from '../middleware';

const run = (state: SetupState, path: string) =>
  setupMiddleware(async () => state)(new NextRequest(`https://admin.example.com${path}`));
const location = async (state: SetupState, path: string) => (await run(state, path)).headers.get('location');

/** O admin redireciona nos dois estados do primeiro acesso. */
describe('middleware do admin: primeiro acesso', () => {
  it.each(['/', '/login', '/auth/google/callback', '/usuarios/1'])('setup pendente: %s vai para /setup', async (path) => {
    expect(await location('required', path)).toBe('https://admin.example.com/setup');
  });

  it('setup pendente: /setup abre', async () => {
    expect(await location('required', '/setup')).toBeNull();
  });

  it('setup feito: /setup vai para o login', async () => {
    expect(await location('done', '/setup')).toBe('https://admin.example.com/login');
  });

  it('setup feito: painel sem sessão vai para o login com next; login abre', async () => {
    expect(await location('done', '/usuarios')).toBe('https://admin.example.com/login?next=%2Fusuarios');
    expect(await location('done', '/login')).toBeNull();
  });

  it('API fora (unknown): segue o fluxo normal, sem mandar para /setup', async () => {
    expect(await location('unknown', '/login')).toBeNull();
  });
});
