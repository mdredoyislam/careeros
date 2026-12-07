// Post approval state machine. Pure: the service applies the result, the processor uses 'fire'/'fail'.
import { can, type Permission, type Role } from '@careeros/shared';

export const POST_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'READY', 'PUBLISHED', 'FAILED', 'CANCELLED'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
export type PostAction = 'edit' | 'submit' | 'approve' | 'reject' | 'schedule' | 'cancel' | 'fire' | 'fail' | 'publish' | 'markPublished';

interface Rule { from: readonly PostStatus[]; to: PostStatus | ((from: PostStatus) => PostStatus); permission: Permission | 'system' }

// Editing anything past DRAFT sends it back to DRAFT, so an approved text can never change without re-approval.
const RULES: Record<PostAction, Rule> = {
  edit: { from: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'FAILED', 'CANCELLED'], to: 'DRAFT', permission: 'content.write' },
  submit: { from: ['DRAFT', 'FAILED'], to: 'PENDING_APPROVAL', permission: 'content.write' },
  approve: { from: ['PENDING_APPROVAL'], to: 'APPROVED', permission: 'content.approve' },
  reject: { from: ['PENDING_APPROVAL'], to: 'DRAFT', permission: 'content.approve' },
  schedule: { from: ['APPROVED', 'SCHEDULED'], to: 'SCHEDULED', permission: 'content.write' },
  cancel: { from: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'READY'], to: 'CANCELLED', permission: 'content.write' },
  fire: { from: ['SCHEDULED'], to: 'READY', permission: 'system' },
  fail: { from: ['SCHEDULED'], to: 'FAILED', permission: 'system' },
  // Worker posted it through the platform API (only for posts the approver opted into autoPublish).
  publish: { from: ['SCHEDULED'], to: 'PUBLISHED', permission: 'system' },
  // A human posted a READY post by hand and records it.
  markPublished: { from: ['READY'], to: 'PUBLISHED', permission: 'content.write' },
};

export type TransitionResult = { ok: true; to: PostStatus } | { ok: false; code: 400 | 403; message: string };

const HINT: Partial<Record<PostAction, string>> = {
  schedule: 'Only approved posts can be scheduled',
  approve: 'Only posts waiting for approval can be approved',
  reject: 'Only posts waiting for approval can be rejected',
  edit: 'Cancel the schedule before editing this post',
};

/** `role` null = the system (queue worker), which may only run system actions. */
export function transition(from: PostStatus, action: PostAction, role: Role | null): TransitionResult {
  const r = RULES[action];
  if (r.permission === 'system' ? role !== null : !can(role, r.permission)) {
    return { ok: false, code: 403, message: r.permission === 'system' ? 'Only the scheduler can do this' : `Your role (${role}) cannot ${action} posts` };
  }
  if (!r.from.includes(from)) return { ok: false, code: 400, message: HINT[action] ?? `Cannot ${action} a post that is ${from.toLowerCase().replace('_', ' ')}` };
  return { ok: true, to: typeof r.to === 'function' ? r.to(from) : r.to };
}

/** Actions a role may take on a post in `status`; the web app mirrors this to show buttons. */
export function availableActions(status: PostStatus, role: Role): PostAction[] {
  return (Object.keys(RULES) as PostAction[]).filter((a) => transition(status, a, role).ok);
}
