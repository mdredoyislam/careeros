// Client mirror of the agent API: types, status presentation and the pure helpers the pages share.
import type { AppStatus, SubmitState, Tone } from '@/components/jobs/model';

export type RunStatus = 'QUEUED' | 'RUNNING' | 'NEEDS_REVIEW' | 'DONE' | 'FAILED' | 'CANCELLED';
export type Schedule = 'OFF' | 'DAILY' | 'WEEKLY';

export interface SavedSearch {
  id: string; name: string; keywords: string[]; location: string | null; remoteOnly: boolean; sources: string[];
  cvId: string | null; minScore: number; schedule: Schedule; autoDraft: boolean; maxDrafts: number; lastRunAt: string | null;
  autoRequestApproval?: boolean; autoSubmit?: boolean;
}
export interface AgentStep { id: string; idx: number; kind: string; status: 'ok' | 'skipped' | 'failed'; message: string; createdAt: string }
export interface RunRow {
  id: string; status: RunStatus; trigger: 'MANUAL' | 'SCHEDULE'; leadsFound: number; applicationsDrafted: number; usedAi: boolean; error: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  search: { id: string; name: string } | null; triggeredBy: { id: string; name: string } | null;
}
export interface RunDetail extends RunRow {
  steps: AgentStep[];
  applications: { id: string; status: AppStatus; matchScore: number | null; coverSource: string | null; submitState?: SubmitState | null; createdAt: string; job: { id: string; title: string; company: string; location: string | null; remote: boolean } }[];
}
export interface RunList { items: RunRow[]; total: number; page: number; pageSize: number; usage: { used: number; limit: number | null } }

export const RUN_META: Record<RunStatus, { label: string; tone: Tone }> = {
  QUEUED: { label: 'Queued', tone: 'default' },
  RUNNING: { label: 'Running', tone: 'brand' },
  NEEDS_REVIEW: { label: 'Needs review', tone: 'warning' },
  DONE: { label: 'Done', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'outline' },
};

export const SCHEDULE_LABEL: Record<Schedule, string> = { OFF: 'Manual only', DAILY: 'Daily', WEEKLY: 'Weekly' };
/** "Searches automatically …" wording for the schedule. */
export const AUTO_LABEL: Record<Schedule, string> = { OFF: 'Runs only when you press Run', DAILY: 'Searches automatically every day', WEEKLY: 'Searches automatically every week' };

export const STEP_LABEL: Record<string, string> = { discover: 'Search job boards', shortlist: 'Shortlist the best matches', draft: 'Draft applications', notify: 'Email a summary' };
export const STEP_ORDER = ['discover', 'shortlist', 'draft', 'notify'];

export const isActive = (s: RunStatus | undefined) => s === 'QUEUED' || s === 'RUNNING';

/** Poll every 2s while the run is in flight, otherwise stop. */
export const pollInterval = (s: RunStatus | undefined) => (isActive(s) ? 2000 : 0);

/** Recorded steps plus placeholders for the ones still to come, so the timeline shows the whole plan. */
export function timelineSteps(steps: AgentStep[], status: RunStatus): ({ kind: string; state: 'ok' | 'skipped' | 'failed' | 'current' | 'pending'; message: string | null })[] {
  const done = new Map<string, AgentStep>();
  for (const s of steps) done.set(s.kind, s); // a retried step's latest row wins
  let current = status === 'RUNNING'; // the first unrecorded step is the one in progress
  return STEP_ORDER.map((kind) => {
    const s = done.get(kind);
    if (s) return { kind, state: s.status, message: s.message };
    if (current) { current = false; return { kind, state: 'current' as const, message: null }; }
    return { kind, state: 'pending' as const, message: null };
  });
}

/** Runs this UTC month, for the meter when the API didn't send usage. */
export function runsThisMonth(runs: { createdAt: string }[], now = new Date()) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  return runs.filter((r) => new Date(r.createdAt).getTime() >= start).length;
}
