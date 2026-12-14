import type { Mailer } from '../mail/mailer';
import { CodeChallenges, type CodeStore } from './code-challenges';

/** Store em memória com a mesma semântica de `updateMany` condicional do Prisma. */
function memoryStore() {
  const rows: Record<string, any>[] = [];
  let seq = 0;
  const matches = (row: Record<string, any>, where: Record<string, any>) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('gt' in v) return row[k] > v.gt;
        if ('gte' in v) return row[k] >= v.gte;
      }
      return (row[k] ?? null) === v;
    });
  const store: CodeStore = {
    async findFirst({ where }) {
      const found = rows.filter((r) => matches(r, where)).sort((a, b) => b.createdAt - a.createdAt);
      return (found[0] as any) ?? null;
    },
    async count({ where }) {
      return rows.filter((r) => matches(r, where)).length;
    },
    async create({ data }) {
      rows.push({ id: String(++seq), attempts: 0, consumedAt: null, createdAt: new Date(Date.now() + seq), ...data });
    },
    async update({ where, data }) {
      const row = rows.find((r) => r.id === where.id)!;
      for (const [k, v] of Object.entries(data)) row[k] = (v as any)?.increment ? row[k] + (v as any).increment : v;
    },
    async updateMany({ where, data }) {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  };
  return { store, rows };
}

function setup() {
  const sent: string[] = [];
  const mailer: Mailer = { send: async (m: { text: string }) => void sent.push(m.text) } as unknown as Mailer;
  const { store, rows } = memoryStore();
  const lastCode = () => /(\d{6})/.exec(sent.at(-1)!)![1]!;
  return { codes: new CodeChallenges(store, mailer), rows, lastCode };
}

const user = { id: 'u1', email: 'a@example.com' };

describe('CodeChallenges', () => {
  it('MFA: o código só vale com o challenge certo', async () => {
    const { codes, lastCode } = setup();
    const { challengeToken } = await codes.issue(user, 'MFA');
    await expect(codes.verifyMfa('outro-challenge', lastCode())).rejects.toThrow('CODE_EXPIRED');
    await expect(codes.verifyMfa(challengeToken!, lastCode())).resolves.toBe('u1');
  });

  it('código de LOGIN não serve como MFA e vice-versa', async () => {
    const { codes, lastCode } = setup();
    await codes.issue(user, 'LOGIN');
    const loginCode = lastCode();
    await expect(codes.verifyMfa('x', loginCode)).rejects.toThrow('CODE_EXPIRED');
    await expect(codes.verifyLogin('u1', loginCode)).resolves.toBe('u1');
  });

  it('duas verificações em corrida: só uma passa', async () => {
    const { codes, lastCode } = setup();
    const { challengeToken } = await codes.issue(user, 'MFA');
    const code = lastCode();
    const results = await Promise.allSettled([codes.verifyMfa(challengeToken!, code), codes.verifyMfa(challengeToken!, code)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('5 erros travam o código', async () => {
    const { codes, lastCode } = setup();
    const { challengeToken } = await codes.issue(user, 'MFA');
    const wrong = lastCode() === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(codes.verifyMfa(challengeToken!, wrong)).rejects.toThrow('CODE_INVALID');
    await expect(codes.verifyMfa(challengeToken!, lastCode())).rejects.toThrow('CODE_LOCKED');
  });

  it('cooldown de reenvio e teto por hora', async () => {
    const { codes, rows } = setup();
    await codes.issue(user, 'LOGIN');
    await expect(codes.issue(user, 'LOGIN')).rejects.toThrow('CODE_COOLDOWN');
    // Envelhece os códigos para passar do cooldown e confere o teto de 5 por hora.
    for (let i = 0; i < 4; i++) {
      rows.forEach((r) => (r.createdAt = new Date(r.createdAt.getTime() - 61_000)));
      await codes.issue(user, 'LOGIN');
    }
    rows.forEach((r) => (r.createdAt = new Date(r.createdAt.getTime() - 61_000)));
    await expect(codes.issue(user, 'LOGIN')).rejects.toThrow('CODE_COOLDOWN');
  });
});
