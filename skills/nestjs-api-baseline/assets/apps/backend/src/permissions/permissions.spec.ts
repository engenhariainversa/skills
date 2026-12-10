import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STAFF_PERMISSIONS, STAFF_ROLES, staffCan, type StaffPermission, type StaffRole } from '../staff-auth/staff-permissions';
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

const EXPECTED_STAFF: Record<StaffPermission, StaffRole[]> = {
  'staff.manage': ['admin'],
  'settings.edit': ['admin'],
  'content.edit': ['admin', 'editor'],
  'content.publish': ['admin', 'editor'],
  'users.view': ['admin', 'editor', 'support'],
  'users.suspend': ['admin'],
};

describe('matriz de permissões de staff (separada da do app)', () => {
  it('lista exatamente as permissões esperadas', () => {
    expect(Object.keys(STAFF_PERMISSIONS).sort()).toEqual(Object.keys(EXPECTED_STAFF).sort());
  });

  it.each(Object.entries(EXPECTED_STAFF) as [StaffPermission, StaffRole[]][])('%s -> %j', (permission, roles) => {
    for (const role of STAFF_ROLES) expect(staffCan(role, permission)).toBe(roles.includes(role));
  });

  it('papel do app não vale no staff e vice-versa', () => {
    for (const role of ROLES) for (const p of Object.keys(STAFF_PERMISSIONS) as StaffPermission[]) expect(staffCan(role, p)).toBe(false);
    for (const role of STAFF_ROLES) for (const p of Object.keys(PERMISSIONS) as Permission[]) expect(can(role, p)).toBe(false);
  });
});

/**
 * Toda mutation declara a permissão: uma nova não nasce aberta para todo papel. Lido do fonte:
 * os decorators ficam entre `@Mutation(` e o nome do método.
 */
describe('resolvers', () => {
  const SRC = join(__dirname, '..');
  /** Mutations da própria sessão (login, MFA, refresh, logout): abertas por definição. */
  const OPEN = new Set([
    'signInWithGoogle',
    'signInWithGoogleIdToken',
    'verifyMfaCode',
    'resendMfaCode',
    'requestLoginCode',
    'verifyLoginCode',
    'refreshSession',
    'logout',
    'staffSignInWithGoogle',
    'staffResendMfaCode',
    'staffVerifyMfaCode',
    'staffRefreshSession',
    'staffLogout',
  ]);
  /** Resolver de staff mora em `staff-*` e usa `@StaffCan`; o do app usa `@Can`. Nunca o contrário. */
  const isStaffFile = (file: string) => /(^|[\\/])staff-[^\\/]*[\\/]/.test(file) || /(^|[\\/])staff[^\\/]*\.resolver\.ts$/.test(file);

  const mutations = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.resolver.ts'))
    .flatMap((file) => {
      const text = readFileSync(join(SRC, file), 'utf8');
      return [...text.matchAll(/@Mutation\(([\s\S]*?)\n\s+(?:async\s+)?(\w+)\(/g)].map((m) => ({ file, name: m[2]!, decorators: m[1]! }));
    });

  it('encontra as mutations', () => {
    expect(mutations.length).toBeGreaterThan(0);
  });

  it('toda mutation do app tem @Can e toda de staff tem @StaffCan', () => {
    const missing = mutations
      .filter((m) => !OPEN.has(m.name))
      .filter((m) => !m.decorators.includes(isStaffFile(m.file) ? '@StaffCan(' : '@Can('))
      .map((m) => `${m.file}: ${m.name}`);
    expect(missing).toEqual([]);
  });

  it('nenhum resolver mistura as populações', () => {
    const mixed = mutations
      .filter((m) => (isStaffFile(m.file) ? m.decorators.includes('@Can(') : m.decorators.includes('@StaffCan(')))
      .map((m) => `${m.file}: ${m.name}`);
    expect(mixed).toEqual([]);
  });
});
