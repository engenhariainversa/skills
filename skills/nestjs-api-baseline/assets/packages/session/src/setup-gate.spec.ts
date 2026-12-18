import { createSetupStatus, setupRedirect, type SetupState } from './setup-gate';

describe('setupRedirect', () => {
  const login = { loginPath: '/login' };

  it.each(['/', '/login', '/auth/google/callback', '/usuarios/1', '/setupx'])('setup pendente: %s vai para /setup', (path) => {
    expect(setupRedirect(path, 'required', login)).toBe('/setup');
  });

  it('setup pendente: /setup fica', () => {
    expect(setupRedirect('/setup', 'required', login)).toBeNull();
  });

  it('setup feito: /setup vai para o login e o resto segue', () => {
    expect(setupRedirect('/setup', 'done', login)).toBe('/login');
    expect(setupRedirect('/setup/qualquer', 'done', login)).toBe('/login');
    expect(setupRedirect('/usuarios', 'done', login)).toBeNull();
  });

  it('estado desconhecido não redireciona', () => {
    expect(setupRedirect('/usuarios', 'unknown', login)).toBeNull();
    expect(setupRedirect('/setup', 'unknown', login)).toBeNull();
  });
});

describe('createSetupStatus', () => {
  function fakeApi(answers: (boolean | 'erro')[]) {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      const next = answers.shift();
      if (next === 'erro' || next === undefined) throw new Error('rede');
      return new Response(JSON.stringify({ required: next }), { status: 200 });
    }) as unknown as typeof fetch;
    return { calls, f };
  }

  it('done fica em cache para sempre', async () => {
    const api = fakeApi([false]);
    const status = createSetupStatus({ url: 'http://api/setup/status', fetch: api.f });
    const states: SetupState[] = [await status(), await status(), await status()];
    expect(states).toEqual(['done', 'done', 'done']);
    expect(api.calls).toHaveLength(1);
  });

  it('required vale o TTL e depois pergunta de novo (true → false)', async () => {
    let clock = 0;
    const api = fakeApi([true, false]);
    const status = createSetupStatus({ url: 'http://api/setup/status', fetch: api.f, now: () => clock, pendingTtlMs: 5_000 });
    expect(await status()).toBe('required');
    clock = 4_999;
    expect(await status()).toBe('required');
    expect(api.calls).toHaveLength(1);
    clock = 5_000;
    expect(await status()).toBe('done');
    expect(api.calls).toHaveLength(2);
  });

  it('erro vira unknown e não fica em cache', async () => {
    const api = fakeApi(['erro', true]);
    const status = createSetupStatus({ url: 'http://api/setup/status', fetch: api.f });
    expect(await status()).toBe('unknown');
    expect(await status()).toBe('required');
  });
});
