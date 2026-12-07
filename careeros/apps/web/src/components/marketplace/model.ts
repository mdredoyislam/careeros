// Client mirror of the marketplace API: types, status presentation and the action rules (same as apps/api/src/marketplace/rules.ts).
import { can, type Role } from '@careeros/shared';
import type { Tone } from '@/components/jobs/model';

export type TaskStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'RUNNING' | 'NEEDS_USER' | 'DONE' | 'FAILED' | 'CANCELLED';
export type TaskKind = 'UPWORK_PROPOSAL' | 'FIVERR_GIG_UPDATE' | 'UPWORK_PROFILE_UPDATE' | 'FIVERR_PROFILE_UPDATE';
export type MarketPlatform = 'UPWORK' | 'FIVERR';

export interface Meter { used: number; limit: number }
export interface MarketConnection {
  id: string; platform: MarketPlatform; label: string; username: string | null; hasSecret: boolean;
  status: 'NOT_CONNECTED' | 'CONNECTED' | 'NEEDS_ATTENTION' | 'DISABLED'; lastCheckedAt: string | null;
  session: { savedAt: string; lastUsedAt: string | null } | null;
  browserJob: { id: string; mode: string } | null;
  usage: { proposals?: Meter; searches?: Meter; gigUpdates?: Meter; profileUpdates?: Meter };
}
export interface MarketConnections { items: MarketConnection[]; gmailConnected: boolean; plan: 'FREE' | 'PRO' }

export interface ProposalPayload { jobUrl: string; coverLetter: string; rate: number | null; answers: string[]; coverSource?: string; guardNote?: string | null }
export interface GigPayload { gigUrl: string; title: string | null; description: string | null; tags: string[] | null; price: number | null; coverSource?: string; guardNote?: string | null }

/** What the user said the profile says today (preview only; never sent to the site). */
export interface ProfileBefore { title?: string; overview?: string; description?: string; skills?: string[]; hourlyRate?: number }
export interface UpworkProfilePayload { profileUrl: string | null; title: string | null; overview: string | null; skills: string[] | null; hourlyRate: number | null; before?: ProfileBefore | null; coverSource?: string; guardNote?: string | null }
export interface FiverrProfilePayload { profileUrl: string; description: string | null; skills: string[] | null; before?: ProfileBefore | null; coverSource?: string; guardNote?: string | null }
export type TaskPayload = ProposalPayload | GigPayload | UpworkProfilePayload | FiverrProfilePayload;

export type ProfileSuggestion =
  | { site: 'UPWORK'; connectionId: string; cvVersionId: string; suggestion: { title: string; overview: string; skills: string[] } }
  | { site: 'FIVERR'; connectionId: string; cvVersionId: string; suggestion: { description: string; skills: string[] } };

export interface MarketTask {
  id: string; kind: TaskKind; status: TaskStatus; title: string; payload: TaskPayload; error: string | null;
  leadId: string | null; connectionId: string; connection: { id: string; label: string; platform: MarketPlatform } | null;
  createdBy: { id: string; name: string } | null; approvedBy: { id: string; name: string } | null; approvedAt: string | null;
  startedAt: string | null; finishedAt: string | null; createdAt: string; updatedAt: string;
  result: { url: string | null; alreadySubmitted: boolean; note: string | null; ambiguous: boolean; hasScreenshot: boolean };
}

export interface UpworkLead {
  id: string; title: string; url: string | null; snippet: string; score: number | null; postedAt: string | null; foundAt: string; status: string;
  task: { id: string; status: TaskStatus } | null;
}

export interface BrowserJob { id: string; kind: string; state: string; error: string | null; result: unknown }

export const TASK_META: Record<TaskStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'default' },
  PENDING_APPROVAL: { label: 'Awaiting approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'brand' },
  RUNNING: { label: 'Running', tone: 'brand' },
  NEEDS_USER: { label: 'Needs you', tone: 'danger' },
  DONE: { label: 'Done', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'outline' },
};

export const KIND_LABEL: Record<TaskKind, string> = {
  UPWORK_PROPOSAL: 'Upwork proposal', FIVERR_GIG_UPDATE: 'Fiverr gig update', UPWORK_PROFILE_UPDATE: 'Upwork profile update', FIVERR_PROFILE_UPDATE: 'Fiverr profile update',
};
export const siteOfKind = (k: TaskKind): MarketPlatform => (k.startsWith('UPWORK') ? 'UPWORK' : 'FIVERR');
export const isProfileKind = (k: TaskKind) => k === 'UPWORK_PROFILE_UPDATE' || k === 'FIVERR_PROFILE_UPDATE';

/** What a Run does, in words, for the confirm dialog. */
export const RUN_PHRASE: Record<TaskKind, string> = {
  UPWORK_PROPOSAL: 'submit this proposal on Upwork', FIVERR_GIG_UPDATE: 'update this gig on Fiverr',
  UPWORK_PROFILE_UPDATE: 'change your public Upwork profile', FIVERR_PROFILE_UPDATE: 'change your public Fiverr profile',
};

/** The page on the site this task acts on. */
export function taskTarget(t: Pick<MarketTask, 'kind' | 'payload'>): string | null {
  const p = t.payload as unknown as Record<string, unknown>;
  const u = t.kind === 'UPWORK_PROPOSAL' ? p.jobUrl : t.kind === 'FIVERR_GIG_UPDATE' ? p.gigUrl : p.profileUrl;
  return typeof u === 'string' ? u : t.kind === 'UPWORK_PROFILE_UPDATE' ? 'https://www.upwork.com/freelancers/settings/profile' : null;
}
export const PLATFORM_NAME: Record<MarketPlatform, string> = { UPWORK: 'Upwork', FIVERR: 'Fiverr' };

const EDITABLE: TaskStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'NEEDS_USER', 'FAILED'];
const RUNNABLE: TaskStatus[] = ['APPROVED', 'NEEDS_USER', 'FAILED'];

export type TaskAction = 'edit' | 'request' | 'approve' | 'decline' | 'cancel' | 'run';

/** Which buttons to show. The API enforces the same rules; this only hides what would be refused. */
export function taskActions(t: Pick<MarketTask, 'status' | 'approvedBy'>, role: Role | undefined): TaskAction[] {
  const out: TaskAction[] = [];
  const writer = can(role, 'content.write');
  if (writer && EDITABLE.includes(t.status)) out.push('edit');
  if (writer && t.status === 'DRAFT') out.push('request');
  if (can(role, 'marketplace.approve') && t.status === 'PENDING_APPROVAL') out.push('approve', 'decline');
  if (writer && RUNNABLE.includes(t.status) && t.approvedBy) out.push('run');
  if (writer && EDITABLE.includes(t.status)) out.push('cancel');
  return out;
}

export const isActiveTask = (s: TaskStatus) => s === 'RUNNING';

/** Poll while a task runs or a browser window/search job is open. */
export function pollMs(tasks: MarketTask[] | undefined, conns: MarketConnection[] | undefined, pendingJob: boolean) {
  return pendingJob || tasks?.some((t) => isActiveTask(t.status) || t.status === 'APPROVED') || conns?.some((c) => c.browserJob) ? 2500 : 0;
}

export const isProposal = (t: MarketTask): t is MarketTask & { payload: ProposalPayload } => t.kind === 'UPWORK_PROPOSAL';

/** Connection card: what the primary browser button should say. */
export function sessionAction(c: Pick<MarketConnection, 'session' | 'status'>): { label: string; mode: 'login' | 'fix' } {
  if (!c.session) return { label: 'Connect via browser', mode: 'login' };
  return { label: 'Open browser to fix', mode: 'fix' };
}

/** "fiverr.com/<user>/<gig>" or the editor link, https only (mirrors the API's parser loosely). */
export function looksLikeGigUrl(u: string) {
  try {
    const x = new URL(u.trim());
    return x.protocol === 'https:' && /(^|\.)fiverr\.com$/i.test(x.hostname) && x.pathname.split('/').filter(Boolean).length >= 2;
  } catch {
    return false;
  }
}

export const safeHttps = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : undefined);

/** fiverr.com/<username> (or /users/<username>), https only. */
export function looksLikeFiverrProfile(u: string) {
  try {
    const x = new URL(u.trim());
    const parts = x.pathname.split('/').filter(Boolean);
    if (parts[0] === 'users') parts.shift();
    return x.protocol === 'https:' && /(^|\.)fiverr\.com$/i.test(x.hostname) && parts.length === 1 && !['login', 'join', 'inbox', 'seller_dashboard'].includes(parts[0]);
  } catch {
    return false;
  }
}

// ---- before/after preview ----

export type DiffPart = { kind: 'same' | 'add' | 'del'; text: string };

/**
 * Word-level diff (LCS) for the profile preview. Whitespace is kept with each word so joining the parts restores the
 * text. Very long inputs fall back to "all removed, all added" rather than a slow table.
 */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = before.match(/\s*\S+\s*/g) ?? [];
  const b = after.match(/\s*\S+\s*/g) ?? [];
  const norm = (w: string) => w.trim();
  if (a.length * b.length > 250_000) return [...(before ? [{ kind: 'del' as const, text: before }] : []), ...(after ? [{ kind: 'add' as const, text: after }] : [])];
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = norm(a[i]) === norm(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string) => {
    const last = out.at(-1);
    if (last?.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (norm(a[i]) === norm(b[j])) { push('same', b[j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push('del', a[i++]);
    else push('add', b[j++]);
  }
  while (i < a.length) push('del', a[i++]);
  while (j < b.length) push('add', b[j++]);
  return out;
}

/** Skills before/after, case-insensitive. */
export function skillDiff(before: string[], after: string[]) {
  const has = (xs: string[], s: string) => xs.some((x) => x.toLowerCase() === s.toLowerCase());
  return { kept: after.filter((s) => has(before, s)), added: after.filter((s) => !has(before, s)), removed: before.filter((s) => !has(after, s)) };
}
