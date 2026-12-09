import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { can, PERMISSIONS, ROLES, type Permission, type Role } from './permissions';

/** A matriz escrita à mão: mudar permissions.ts obriga a mudar aqui também (revisão consciente). */
const EXPECTED: Record<Permission, Role[]> = {
  'org.edit': ['owner'],
  'org.delete': ['owner'],
  'members.changeRole': ['owner'],
  'members.invite': ['owner', 'manager'],
  'members.remove': ['owner', 'manager'],
  'members.view': ['owner', 'manager', 'member'],
  'apiKeys.manage': ['owner', 'manager'],
  'items.create': ['owner', 'manager', 'member'],
  'items.edit': ['owner', 'manager', 'member'],
  'items.delete': ['owner', 'manager'],
};

describe('matriz de permissões', () => {
  it('lista exatamente as permissões esperadas', () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(Object.entries(EXPECTED) as [Permission, Role[]][])('%s -> %j', (permission, roles) => {
    for (const role of ROLES) expect(can(role, permission)).toBe(roles.includes(role));
  });

  it('sem papel, sem permissão', () => {
    expect(can(null, 'members.view')).toBe(false);
    expect(can('desconhecido', 'items.create')).toBe(false);
  });
});

/**
 * Toda mutation declara a permissão: uma nova não nasce aberta para todo papel. Lido do fonte:
 * os decorators ficam entre `@Mutation(` e o nome do método.
 */
describe('resolvers', () => {
  const SRC = join(__dirname, '..');
  /** Mutations da própria sessão (sem tenant). Cada exceção com o motivo. */
  const OPEN = new Set(['requestLoginCode', 'verifyLoginCode', 'refreshSession', 'logout']);

  const mutations = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.resolver.ts'))
    .flatMap((file) => {
      const text = readFileSync(join(SRC, file), 'utf8');
      return [...text.matchAll(/@Mutation\(([\s\S]*?)\n\s+(?:async\s+)?(\w+)\(/g)].map((m) => ({ file, name: m[2]!, decorators: m[1]! }));
    });

  it('encontra as mutations', () => {
    expect(mutations.length).toBeGreaterThan(0);
  });

  it('toda mutation tem @Can', () => {
    const missing = mutations.filter((m) => !OPEN.has(m.name) && !m.decorators.includes('@Can(')).map((m) => `${m.file}: ${m.name}`);
    expect(missing).toEqual([]);
  });
});
