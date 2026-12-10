/**
 * Permissões da equipe (CMS/admin). Tabela PRÓPRIA, separada da `PERMISSIONS` do app: papel de
 * staff não existe no app e vice-versa. Resolvers de staff conferem por `@StaffCan(...)`.
 *
 * Papéis do mais forte para o mais fraco. Troque pelos do projeto.
 */
export const STAFF_ROLES = ['admin', 'editor', 'support'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

const ALL: readonly StaffRole[] = STAFF_ROLES;
const EDITORS: readonly StaffRole[] = ['admin', 'editor'];
const ADMIN: readonly StaffRole[] = ['admin'];

export const STAFF_PERMISSIONS = {
  'staff.manage': ADMIN, // convidar, mudar papel, desativar membro da equipe
  'settings.edit': ADMIN,
  'content.edit': EDITORS,
  'content.publish': EDITORS,
  'users.view': ALL, // ver usuários do app (suporte)
  'users.suspend': ADMIN,
} as const satisfies Record<string, readonly StaffRole[]>;

export type StaffPermission = keyof typeof STAFF_PERMISSIONS;

export function staffCan(role: string | null | undefined, permission: StaffPermission): boolean {
  return !!role && (STAFF_PERMISSIONS[permission] as readonly string[]).includes(role);
}

export function staffPermissionsOf(role: string | null | undefined): StaffPermission[] {
  return (Object.keys(STAFF_PERMISSIONS) as StaffPermission[]).filter((p) => staffCan(role, p));
}
