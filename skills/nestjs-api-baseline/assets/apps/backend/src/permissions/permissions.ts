/**
 * A tabela única de quem pode o quê. Resolvers conferem por `@Can(...)`; o front lê
 * `me.permissions` só para esconder o que a pessoa não pode usar (esconder não é controle).
 * Mudou um direito? Aqui, e em mais nenhum lugar.
 *
 * Papéis do mais forte para o mais fraco. Troque pelos do projeto.
 */
export const ROLES = ['owner', 'manager', 'member'] as const;
export type Role = (typeof ROLES)[number];

const ALL: readonly Role[] = ROLES;
const MANAGERS: readonly Role[] = ['owner', 'manager'];
const OWNER: readonly Role[] = ['owner'];

export const PERMISSIONS = {
  'org.edit': OWNER,
  'org.delete': OWNER,
  'members.changeRole': OWNER,
  'members.invite': MANAGERS,
  'members.remove': MANAGERS,
  'members.view': ALL,
  'apiKeys.manage': MANAGERS,
  'items.create': ALL,
  'items.edit': ALL,
  'items.delete': MANAGERS,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: string | null | undefined, permission: Permission): boolean {
  return !!role && (PERMISSIONS[permission] as readonly string[]).includes(role);
}

/** Todas as permissões de um papel, na ordem da tabela (vai em `me.permissions`). */
export function permissionsOf(role: string | null | undefined): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}
