// Pure step logic for the agent worker, unit-tested directly. The service does the I/O around these.
import { can, type Role } from '@careeros/shared';

export const AGENT_QUEUE = 'agent';
export const STEP_KINDS = ['discover', 'shortlist', 'draft', 'notify'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export interface AgentJob { runId: string }

/** What the discovery module returns; bound to DiscoveryService once it lands. */
export interface DiscoveryResult {
  found: number;
  created: number;
  updated: number;
  errors: { source: string; message: string }[];
  leads: { id: string; score: number | null }[];
}
export interface DiscoveryRunner {
  runSearch(workspaceId: string, searchId: string, opts?: { actorId?: string }): Promise<DiscoveryResult>;
}
export const DISCOVERY_RUNNER = Symbol('DISCOVERY_RUNNER');

export interface LeadCandidate { id: string; score: number | null; status: string; jobId: string | null; foundAt: Date }

/** How far under minScore a lead may be for the agent to try a tailored CV (autoTailor). Further off, tailoring can't close it. */
export const TAILOR_MARGIN = 30;

/**
 * Leads from this run worth drafting: unimported NEW ones at or above minScore, best first, at most maxDrafts.
 * With `tailor`, leads within TAILOR_MARGIN under minScore also qualify (after the matches): the agent tailors the CV for them.
 */
export function shortlist(leads: LeadCandidate[], runLeadIds: string[], minScore: number, maxDrafts: number, tailor = false): LeadCandidate[] {
  const inRun = new Set(runLeadIds);
  const floor = tailor ? Math.max(0, minScore - TAILOR_MARGIN) : minScore;
  return leads
    .filter((l) => inRun.has(l.id) && l.status === 'NEW' && !l.jobId && l.score != null && l.score >= floor)
    .sort((a, b) => Number(b.score! >= minScore) - Number(a.score! >= minScore) || (b.score ?? 0) - (a.score ?? 0) || b.foundAt.getTime() - a.foundAt.getTime())
    .slice(0, Math.max(0, maxDrafts));
}

/** A lead under minScore is drafted with a CV version tailored to it. */
export const needsTailor = (score: number | null, minScore: number) => score != null && score < minScore;

export type ActorResolution = { ok: true; actorId: string } | { ok: false; reason: string };

/**
 * Who the drafted rows belong to. A manual run acts as the person who pressed the button; a scheduled run acts as
 * the search's creator, but only while they are still a member who could have drafted these by hand.
 */
export function resolveActor(
  run: { trigger: 'MANUAL' | 'SCHEDULE'; triggeredById: string | null },
  search: { createdById: string },
  roleOf: (userId: string) => Role | null,
): ActorResolution {
  const id = run.trigger === 'MANUAL' ? run.triggeredById : search.createdById;
  if (!id) return { ok: false, reason: 'The person who started this run no longer has an account' };
  const role = roleOf(id);
  if (!role) return { ok: false, reason: 'The search owner is no longer a member of this workspace, so nothing was drafted' };
  if (!can(role, 'content.write')) return { ok: false, reason: `The search owner's role (${role}) cannot draft applications, so nothing was drafted` };
  return { ok: true, actorId: id };
}

/** Steps already recorded ok are skipped when BullMQ retries the job. */
export function doneKinds(steps: { kind: string; status: string }[]): Set<string> {
  return new Set(steps.filter((s) => s.status === 'ok' || s.status === 'skipped').map((s) => s.kind));
}

/** Is this search due for a scheduled run? */
export function isDue(search: { schedule: string; lastRunAt: Date | null }, now = new Date()): boolean {
  const every = search.schedule === 'DAILY' ? 24 * 3_600_000 : search.schedule === 'WEEKLY' ? 7 * 24 * 3_600_000 : 0;
  if (!every) return false;
  // 5 minutes of slack so a tick landing just before the 24h mark doesn't push the run a whole tick later.
  return !search.lastRunAt || now.getTime() - search.lastRunAt.getTime() >= every - 5 * 60_000;
}

/** BullMQ id for a scheduled run: one per search per UTC day (or ISO-ish week for weekly), so ticks never double-enqueue. */
export function scheduledJobId(searchId: string, schedule: string, now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  if (schedule !== 'WEEKLY') return `run:${searchId}:${day}`;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
  return `run:${searchId}:w${monday.toISOString().slice(0, 10)}`;
}

export const monthStartUtc = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
