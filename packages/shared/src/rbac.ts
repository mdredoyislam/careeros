// Single source of truth for workspace roles and what each may do.
// Used by the API guards and by the web UI to hide actions a user cannot take.

export const ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'workspace.read',
  'workspace.update',
  'workspace.delete',
  'members.read',
  'members.invite',
  'members.updateRole',
  'members.remove',
  'audit.read',
  'content.read',
  'content.write',
  'content.approve',
  'connections.manage',
  'marketplace.approve',
  'billing.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: Permission[] = ['workspace.read', 'members.read', 'content.read'];
const MEMBER: Permission[] = [...VIEWER, 'content.write'];
const ADMIN: Permission[] = [
  ...MEMBER, 'workspace.update', 'members.invite', 'members.updateRole', 'members.remove', 'audit.read', 'content.approve',
  'connections.manage', 'marketplace.approve',
];
const OWNER: Permission[] = [...ADMIN, 'workspace.delete', 'billing.manage'];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set(OWNER),
  ADMIN: new Set(ADMIN),
  MEMBER: new Set(MEMBER),
  VIEWER: new Set(VIEWER),
};

/** Higher number = more privilege. */
export const ROLE_RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return !!role && ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Whether `actor` may assign `target` role to (or remove) someone currently holding `current`.
 * Nobody may touch a role above their own; only owners may grant or revoke OWNER.
 */
export function canManageRole(actor: Role, current: Role, target?: Role): boolean {
  if (!can(actor, 'members.updateRole')) return false;
  if (ROLE_RANK[current] > ROLE_RANK[actor]) return false;
  if (target && ROLE_RANK[target] > ROLE_RANK[actor]) return false;
  if ((current === 'OWNER' || target === 'OWNER') && actor !== 'OWNER') return false;
  return true;
}

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}
