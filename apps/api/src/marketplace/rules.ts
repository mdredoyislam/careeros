// Marketplace task rules, pure so they are unit-tested directly. The service does the I/O around these.
// One approved task is one public action: the agent drafts, an owner/admin approves, and only then a browser submits.
import { can, MARKET_LIMITS, type MarketLimits, type Plan, type Role } from '@careeros/shared';

export const MARKET_QUEUE = 'market';
export const TASK_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'NEEDS_USER', 'DONE', 'FAILED', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskKind = 'UPWORK_PROPOSAL' | 'FIVERR_GIG_UPDATE' | 'UPWORK_PROFILE_UPDATE' | 'FIVERR_PROFILE_UPDATE';
export const TASK_KINDS: readonly TaskKind[] = ['UPWORK_PROPOSAL', 'FIVERR_GIG_UPDATE', 'UPWORK_PROFILE_UPDATE', 'FIVERR_PROFILE_UPDATE'];
export const siteOfKind = (k: TaskKind): 'UPWORK' | 'FIVERR' => (k.startsWith('UPWORK') ? 'UPWORK' : 'FIVERR');

/** Content can still change (and any change sends it back to DRAFT). */
export const EDITABLE: readonly TaskStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'NEEDS_USER', 'FAILED'];
/** A run may start from these, and only while the approval still stands. */
export const RUNNABLE: readonly TaskStatus[] = ['APPROVED', 'NEEDS_USER', 'FAILED'];
export const CANCELLABLE = EDITABLE;

export type TaskAction = 'edit' | 'request' | 'approve' | 'decline' | 'cancel' | 'run';

export interface TaskFacts {
  status: TaskStatus;
  /** approvedById is set and the content has not changed since. */
  approved: boolean;
  /** The last run broke after Submit: the site may already have the proposal. */
  ambiguous: boolean;
}

export type Check = { ok: true; to: TaskStatus } | { ok: false; code: 400 | 403 | 409; message: string };

const no = (code: 400 | 403 | 409, message: string): Check => ({ ok: false, code, message });

/**
 * Whether `role` may do `action` on a task in this state, and the status it moves to. `run` returns RUNNING here; the
 * service leaves the row as is until the worker claims it, so an edit in between still wins.
 */
export function checkAction(action: TaskAction, t: TaskFacts, role: Role, opts: { checked?: boolean } = {}): Check {
  const writer = can(role, 'content.write');
  switch (action) {
    case 'edit':
      if (!writer) return no(403, 'Your role cannot edit marketplace drafts');
      if (!EDITABLE.includes(t.status)) return no(409, t.status === 'RUNNING' ? 'The browser is working on this task right now' : `A ${label(t.status)} task can no longer be edited`);
      return { ok: true, to: 'DRAFT' }; // any edit, even after approval, needs a fresh approval
    case 'request':
      if (!writer) return no(403, 'Your role cannot request approval');
      if (t.status !== 'DRAFT') return no(409, 'Only drafts can be sent for approval');
      return { ok: true, to: 'PENDING_APPROVAL' };
    case 'approve':
    case 'decline':
      if (!can(role, 'marketplace.approve')) return no(403, 'Only workspace owners and admins can approve marketplace tasks');
      if (t.status !== 'PENDING_APPROVAL') return no(409, 'This task is not waiting for approval');
      return { ok: true, to: action === 'approve' ? 'APPROVED' : 'DRAFT' };
    case 'cancel':
      if (!writer) return no(403, 'Your role cannot cancel marketplace tasks');
      if (!CANCELLABLE.includes(t.status)) return no(409, `A ${label(t.status)} task cannot be cancelled`);
      return { ok: true, to: 'CANCELLED' };
    case 'run':
      if (!writer) return no(403, 'Your role cannot run marketplace tasks');
      if (t.status === 'DONE') return no(409, 'This task already ran. Each approved task submits exactly once.');
      if (t.status === 'RUNNING') return no(409, 'This task is already running');
      if (!RUNNABLE.includes(t.status) || !t.approved) return no(409, 'An owner or admin must approve this task before it can run');
      if (t.ambiguous && !opts.checked) return no(409, 'The last run stopped after Submit. Check the site first, then confirm you checked before retrying.');
      return { ok: true, to: 'RUNNING' };
  }
}

const label = (s: TaskStatus) => s.toLowerCase().replace('_', ' ');

/** Statuses the worker may claim from. Anything else (DONE, RUNNING, DRAFT, …) is refused: one approval, one submit. */
export function canClaim(t: TaskFacts): boolean {
  return RUNNABLE.includes(t.status) && t.approved;
}

export type LimitKind = 'proposal' | 'gig' | 'search' | 'profile';
const LIMIT_KEY: Record<LimitKind, keyof MarketLimits> = { proposal: 'proposalsPerDay', gig: 'gigUpdatesPerDay', search: 'searchesPerDay', profile: 'profileUpdatesPerDay' };
const KIND_LIMIT: Record<TaskKind, LimitKind> = { UPWORK_PROPOSAL: 'proposal', FIVERR_GIG_UPDATE: 'gig', UPWORK_PROFILE_UPDATE: 'profile', FIVERR_PROFILE_UPDATE: 'profile' };
export const limitKindOf = (k: TaskKind): LimitKind => KIND_LIMIT[k];

export function marketLimit(plan: Plan, kind: LimitKind): number {
  return MARKET_LIMITS[plan][LIMIT_KEY[kind]];
}

/** Per connection, rolling 24 hours. `used` counts runs that already started in the window (this one excluded). */
export function limitError(plan: Plan, kind: LimitKind, used: number): string | null {
  const max = marketLimit(plan, kind);
  if (used < max) return null;
  const what = { proposal: 'proposals', gig: 'gig updates', search: 'Upwork searches', profile: max === 1 ? 'profile update' : 'profile updates' }[kind];
  return `Daily limit reached: ${max} ${what} per account per 24 hours on the ${plan === 'PRO' ? 'Pro' : 'Free'} plan. This keeps your account's activity human-paced; try again later.`;
}

export const dayAgo = (now = new Date()) => new Date(now.getTime() - 24 * 3_600_000);

/** Required content before a task can be sent for approval. Returns a reason, or null when complete. */
export function incomplete(kind: TaskKind, payload: Record<string, unknown>): string | null {
  if (kind === 'UPWORK_PROPOSAL') {
    const cover = typeof payload.coverLetter === 'string' ? payload.coverLetter.trim() : '';
    if (typeof payload.jobUrl !== 'string' || !payload.jobUrl) return 'The proposal has no Upwork job link';
    if (cover.length < 50) return 'Write a cover letter of at least 50 characters';
    return null;
  }
  const filled = (k: string) => (Array.isArray(payload[k]) ? (payload[k] as unknown[]).length > 0 : payload[k] != null && payload[k] !== '');
  if (kind === 'UPWORK_PROFILE_UPDATE') {
    return ['title', 'overview', 'skills', 'hourlyRate'].some(filled) ? null : 'Change at least one of title, overview, skills or hourly rate';
  }
  if (kind === 'FIVERR_PROFILE_UPDATE') {
    if (typeof payload.profileUrl !== 'string' || !payload.profileUrl) return 'Add your Fiverr profile link';
    return ['description', 'skills'].some(filled) ? null : 'Change the description or skills';
  }
  if (typeof payload.gigUrl !== 'string' || !payload.gigUrl) return 'Add the Fiverr gig link';
  const has = ['title', 'description', 'price'].some((k) => payload[k] != null && payload[k] !== '') || (Array.isArray(payload.tags) && payload.tags.length > 0);
  return has ? null : 'Change at least one of title, description, tags or price';
}
