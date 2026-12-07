// Application state machine. Pure: no I/O, so the rules are unit-tested and the service only enforces them.
import { can, type Permission, type Role } from '@careeros/shared';

export const STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN'] as const;
export type AppStatus = (typeof STATUSES)[number];

interface Rule { to: AppStatus; permission: Permission; noteRequired?: boolean }

/**
 * Every legal edge and who may take it. Anything absent is illegal.
 * SUBMITTED only follows APPROVED: a human approved it, then either they applied on the job site or, if they turned on
 * auto-apply, the apply worker did it for them (recorded through this same edge). Nothing is submitted without approval.
 */
const RULES: Record<AppStatus, Rule[]> = {
  DRAFT: [{ to: 'PENDING_APPROVAL', permission: 'content.write' }, { to: 'WITHDRAWN', permission: 'content.write' }],
  PENDING_APPROVAL: [
    { to: 'APPROVED', permission: 'content.approve' },
    { to: 'DRAFT', permission: 'content.approve', noteRequired: true }, // reject: tell the author why
    { to: 'WITHDRAWN', permission: 'content.write' },
  ],
  APPROVED: [
    { to: 'SUBMITTED', permission: 'content.write' },
    { to: 'DRAFT', permission: 'content.write' }, // reopen to edit; it must be approved again
    { to: 'WITHDRAWN', permission: 'content.write' },
  ],
  SUBMITTED: [
    { to: 'INTERVIEW', permission: 'content.write' },
    { to: 'OFFER', permission: 'content.write' },
    { to: 'REJECTED', permission: 'content.write' },
    { to: 'WITHDRAWN', permission: 'content.write' },
  ],
  INTERVIEW: [
    { to: 'OFFER', permission: 'content.write' },
    { to: 'REJECTED', permission: 'content.write' },
    { to: 'WITHDRAWN', permission: 'content.write' },
  ],
  OFFER: [{ to: 'REJECTED', permission: 'content.write' }, { to: 'WITHDRAWN', permission: 'content.write' }],
  REJECTED: [],
  WITHDRAWN: [],
};

export type TransitionCheck =
  | { ok: true }
  | { ok: false; reason: 'illegal' | 'forbidden' | 'note_required'; message: string };

export function checkTransition(from: AppStatus, to: AppStatus, role: Role, note?: string | null): TransitionCheck {
  const rule = RULES[from].find((r) => r.to === to);
  if (!rule) return { ok: false, reason: 'illegal', message: `Cannot move an application from ${from} to ${to}` };
  if (!can(role, rule.permission)) return { ok: false, reason: 'forbidden', message: `Your role (${role}) cannot move ${from} to ${to}` };
  if (rule.noteRequired && !note?.trim()) return { ok: false, reason: 'note_required', message: 'Add a note explaining what to change' };
  return { ok: true };
}

/** Targets this role may move to from `from`; the UI uses it to show only valid buttons. */
export function nextStatuses(from: AppStatus, role: Role): AppStatus[] {
  return RULES[from].filter((r) => can(role, r.permission)).map((r) => r.to);
}

/** Only drafts are editable; editing anything later would bypass approval. */
export const isEditable = (s: AppStatus) => s === 'DRAFT';
