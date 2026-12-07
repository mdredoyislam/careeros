import { doneKinds, isDue, resolveActor, scheduledJobId, shortlist, type LeadCandidate } from './steps';

const lead = (id: string, score: number | null, o: Partial<LeadCandidate> = {}): LeadCandidate => ({ id, score, status: 'NEW', jobId: null, foundAt: new Date('2026-12-01'), ...o });

describe('shortlist', () => {
  const leads = [lead('a', 90), lead('b', 55), lead('c', 70), lead('d', 95, { status: 'DISMISSED' }), lead('e', 99, { jobId: 'j1' }), lead('f', 80), lead('g', null), lead('x', 100)];
  it('keeps unimported NEW leads from this run at or above minScore, best first, capped', () => {
    expect(shortlist(leads, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 60, 2).map((l) => l.id)).toEqual(['a', 'f']);
    expect(shortlist(leads, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 60, 10).map((l) => l.id)).toEqual(['a', 'f', 'c']);
  });
  it('ignores leads found by other runs and unscored leads', () => {
    expect(shortlist(leads, ['g', 'b'], 0, 5).map((l) => l.id)).toEqual(['b']);
    expect(shortlist(leads, [], 0, 5)).toEqual([]);
  });
  it('treats minScore as inclusive and maxDrafts 0 as none', () => {
    expect(shortlist(leads, ['c'], 70, 3).map((l) => l.id)).toEqual(['c']);
    expect(shortlist(leads, ['a'], 0, 0)).toEqual([]);
  });
});

describe('resolveActor', () => {
  const roles: Record<string, 'OWNER' | 'MEMBER' | 'VIEWER'> = { owner: 'OWNER', member: 'MEMBER', viewer: 'VIEWER' };
  const roleOf = (id: string) => roles[id] ?? null;
  it('manual runs act as the person who started them', () => {
    expect(resolveActor({ trigger: 'MANUAL', triggeredById: 'member' }, { createdById: 'owner' }, roleOf)).toEqual({ ok: true, actorId: 'member' });
  });
  it('scheduled runs act as the search creator', () => {
    expect(resolveActor({ trigger: 'SCHEDULE', triggeredById: null }, { createdById: 'owner' }, roleOf)).toEqual({ ok: true, actorId: 'owner' });
  });
  it('refuses a creator who left or lost content.write', () => {
    const gone = resolveActor({ trigger: 'SCHEDULE', triggeredById: null }, { createdById: 'left' }, roleOf);
    expect(gone).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer a member/) });
    expect(resolveActor({ trigger: 'SCHEDULE', triggeredById: null }, { createdById: 'viewer' }, roleOf)).toMatchObject({ ok: false, reason: expect.stringMatching(/VIEWER/) });
    expect(resolveActor({ trigger: 'MANUAL', triggeredById: null }, { createdById: 'owner' }, roleOf).ok).toBe(false);
  });
});

describe('idempotent retry', () => {
  it('skips steps recorded ok or skipped, reruns failed ones', () => {
    const d = doneKinds([{ kind: 'discover', status: 'ok' }, { kind: 'shortlist', status: 'ok' }, { kind: 'draft', status: 'failed' }, { kind: 'notify', status: 'skipped' }]);
    expect([...d].sort()).toEqual(['discover', 'notify', 'shortlist']);
  });
});

describe('scheduling', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  it('is due after 24h (daily) or 7d (weekly), never when OFF', () => {
    expect(isDue({ schedule: 'DAILY', lastRunAt: null }, now)).toBe(true);
    expect(isDue({ schedule: 'DAILY', lastRunAt: new Date('2026-12-05T09:00:00Z') }, now)).toBe(true);
    expect(isDue({ schedule: 'DAILY', lastRunAt: new Date('2026-12-06T01:00:00Z') }, now)).toBe(false);
    expect(isDue({ schedule: 'WEEKLY', lastRunAt: new Date('2026-12-02T10:00:00Z') }, now)).toBe(false);
    expect(isDue({ schedule: 'WEEKLY', lastRunAt: new Date('2026-11-28T10:00:00Z') }, now)).toBe(true);
    expect(isDue({ schedule: 'OFF', lastRunAt: null }, now)).toBe(false);
  });
  it('dedupes by day for daily and by week for weekly', () => {
    expect(scheduledJobId('s1', 'DAILY', now)).toBe('run:s1:2026-12-06');
    expect(scheduledJobId('s1', 'WEEKLY', now)).toBe('run:s1:w2026-11-30'); // Sunday belongs to the week of Mon 30 Nov
    expect(scheduledJobId('s1', 'WEEKLY', new Date('2026-12-01T00:00:00Z'))).toBe('run:s1:w2026-11-30');
  });
});
