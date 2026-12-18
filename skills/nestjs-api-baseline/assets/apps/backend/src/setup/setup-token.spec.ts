import { staffCan } from '../staff-auth/staff-permissions';
import { safeEqual, SetupToken } from './setup-token';

/** Gravador do log sem `jest.fn`/`vi.fn`: o spec roda igual no Jest e no Vitest. */
function recorder() {
  const calls: string[][] = [];
  return { calls, log: (lines: string[]) => void calls.push(lines) };
}

describe('SetupToken', () => {
  it('compara em tempo constante sem lançar com tamanhos diferentes', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('a', 'a-bem-mais-comprido')).toBe(false);
  });

  it('token do env: aceita só ele e nunca vai para o log', () => {
    const { calls, log } = recorder();
    const token = new SetupToken('token-do-env-com-mais-de-32-caracteres', log);
    expect(token.matches('token-do-env-com-mais-de-32-caracteres')).toBe(true);
    expect(token.matches('outro')).toBe(false);
    expect(token.source).toBe('env');
    expect(calls).toEqual([]);
  });

  it('sem env: gera um token, imprime UMA vez e mantém o mesmo', () => {
    const { calls, log } = recorder();
    const token = new SetupToken(undefined, log);
    const first = token.current();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token.current()).toBe(first);
    expect(token.matches(first)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.join('\n')).toContain(`SETUP_TOKEN=${first}`);
  });

  it.each([undefined, null, 42, '', 'x'.repeat(257)])('recusa %p sem comparar', (provided) => {
    expect(new SetupToken('token-do-env-com-mais-de-32-caracteres', recorder().log).matches(provided)).toBe(false);
  });
});

describe('papel do primeiro admin', () => {
  it('o papel mais forte tem staff.manage (convida o resto da equipe)', async () => {
    // Import tardio: setup.service lê o env no import, e este spec roda sem banco.
    const { SETUP_ROLE } = await import('./setup.service');
    expect(staffCan(SETUP_ROLE, 'staff.manage')).toBe(true);
  });
});
