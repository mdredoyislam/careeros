// Client mirror of the jobs API: types, status presentation and the pure helpers the pages share.

export const STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN'] as const;
export type AppStatus = (typeof STATUSES)[number];
export type Tone = 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'outline';

export interface JobBrief { id: string; title: string; company: string; url: string | null; location: string | null; remote: boolean; source: string; applyEmail?: string | null }
export interface JobRow extends JobBrief { salary: string | null; keywords: string[]; createdAt: string; _count: { applications: number } }
export interface JobDetail extends JobBrief {
  salary: string | null; keywords: string[]; description: string; createdAt: string; createdBy: { id: string; name: string };
  applications: { id: string; status: AppStatus; matchScore: number | null; createdAt: string }[];
}
/** Auto-apply after approval. null = apply by hand. */
export type SubmitState = 'QUEUED' | 'RUNNING' | 'NEEDS_USER' | 'DONE' | 'FAILED';
export interface ApplicationRow {
  id: string; status: AppStatus; matchScore: number | null; cvVersionId: string | null; createdAt: string; updatedAt: string; submittedAt: string | null;
  submitState?: SubmitState | null; job: JobBrief;
}
export interface AppEvent { id: string; from: AppStatus | null; to: AppStatus; note: string | null; createdAt: string; actor: { id: string; name: string } | null }
export interface ApplicationDetail extends Omit<ApplicationRow, 'job'> {
  job: JobDetail; coverLetter: string | null; coverSource: 'AI' | 'TEMPLATE' | 'MANUAL' | null; notes: string | null;
  approvedAt: string | null; approvedBy: { id: string; name: string } | null; events: AppEvent[]; nextStatuses: AppStatus[];
  submitMessage?: string | null; submitProof?: string | null;
}
export interface Match { matchScore: number; matched: string[]; missing: string[] }

export const STATUS_META: Record<AppStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'outline' },
  PENDING_APPROVAL: { label: 'Awaiting approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'brand' },
  SUBMITTED: { label: 'Submitted', tone: 'brand' },
  INTERVIEW: { label: 'Interview', tone: 'success' },
  OFFER: { label: 'Offer', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'default' },
};

/** Board columns. Closed outcomes share one column so the board fits a laptop screen. */
export const BOARD: { key: string; label: string; statuses: AppStatus[] }[] = [
  { key: 'draft', label: 'Draft', statuses: ['DRAFT'] },
  { key: 'review', label: 'In review', statuses: ['PENDING_APPROVAL'] },
  { key: 'ready', label: 'Ready to apply', statuses: ['APPROVED'] },
  { key: 'applied', label: 'Applied', statuses: ['SUBMITTED'] },
  { key: 'interview', label: 'Interview', statuses: ['INTERVIEW', 'OFFER'] },
  { key: 'closed', label: 'Closed', statuses: ['REJECTED', 'WITHDRAWN'] },
];

export function groupByColumn<T extends { status: AppStatus }>(rows: T[]): Record<string, T[]> {
  const out = Object.fromEntries(BOARD.map((c) => [c.key, [] as T[]]));
  for (const r of rows) out[BOARD.find((c) => c.statuses.includes(r.status))!.key].push(r);
  return out;
}

/** Button label for a move. Rejecting (back to draft from review) reads differently from reopening an approved one. */
export function moveLabel(from: AppStatus, to: AppStatus): string {
  if (to === 'PENDING_APPROVAL') return 'Submit for approval';
  if (to === 'APPROVED') return 'Approve';
  if (to === 'DRAFT') return from === 'PENDING_APPROVAL' ? 'Reject' : 'Reopen as draft';
  if (to === 'SUBMITTED') return 'Mark as submitted';
  if (to === 'INTERVIEW') return 'Got an interview';
  if (to === 'OFFER') return 'Got an offer';
  if (to === 'REJECTED') return 'Mark rejected';
  return 'Withdraw';
}

export const scoreTone = (s: number | null | undefined): Tone => (s == null ? 'outline' : s >= 70 ? 'success' : s >= 40 ? 'warning' : 'danger');

/** Only http(s) links render as anchors; a stored javascript: URL must never become clickable. */
export const safeHref = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : undefined);

/** Sites the agent can apply on after approval. Mirrors the API's apply/rules.ts. */
export const AUTO_APPLY_SITES = ['Greenhouse', 'Lever', 'Ashby', 'Workable'] as const;

export const SUBMIT_META: Record<SubmitState, { label: string; tone: Tone }> = {
  QUEUED: { label: 'Queued to apply', tone: 'default' },
  RUNNING: { label: 'Applying…', tone: 'brand' },
  NEEDS_USER: { label: 'Needs you', tone: 'warning' },
  DONE: { label: 'Applied by agent', tone: 'success' },
  FAILED: { label: 'Auto-apply failed', tone: 'danger' },
};

/** Would the agent's browser handle this job link? Same host/path rules as the API. */
/** How the agent would apply after approval: the job site's form, an email from the connected mailbox, or not at all. */
export function applyRoute(job: Pick<JobBrief, 'url' | 'applyEmail'>, mailboxConnected: boolean): 'site' | 'email' | null {
  if (autoApplySupported(job.url)) return 'site';
  return job.applyEmail && mailboxConnected ? 'email' : null;
}

export function autoApplySupported(url: string | null | undefined): boolean {
  if (!url) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.split('/').filter(Boolean);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(h)) return p[1] === 'jobs' && /^\d+$/.test(p[2] ?? '');
  if (h === 'jobs.lever.co' || h === 'jobs.eu.lever.co') return uuid.test(p[1] ?? '');
  if (h === 'jobs.ashbyhq.com') return uuid.test(p[1] ?? '');
  if (h === 'apply.workable.com') return p[0] === 'j' || p[1] === 'j';
  return false;
}

/** Poll while the agent is working on it. */
export const submitPoll = (s: SubmitState | null | undefined) => (s === 'QUEUED' || s === 'RUNNING' ? 3000 : 0);

/** The "Apply by hand" link inside a NEEDS_USER message, if it names one. */
export function handLink(message: string | null | undefined, fallback?: string | null): string | undefined {
  const m = /(https:\/\/[^\s)]+)/.exec(message ?? '');
  return safeHref(m?.[1]?.replace(/[.,;]+$/, '')) ?? safeHref(fallback);
}
