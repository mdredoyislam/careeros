import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { AgentModule } from '../src/agent/agent.module';
import { AgentService } from '../src/agent/agent.service';
import { DISCOVERY_RUNNER, type DiscoveryRunner } from '../src/agent/steps';
import { AppModule } from '../src/app.module';
import { sample } from '../src/cv/cv.fixture';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let agent: AgentService;
let mailQueue: Queue;
type Agent = Awaited<ReturnType<typeof signup>>['a'];
let owner: Agent;
let member: Agent;
let viewer: Agent;
let ws: string;
let ownerId: string;
let viewerId: string;
let cvId: string;

const base = () => `/api/workspaces/${ws}/agent/runs`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Fake discovery: upserts a few leads for the search, like DiscoveryService does. `delayMs` lets tests catch a run mid-flight.
const behaviour: Record<string, { delayMs?: number; none?: boolean }> = {};
const fakeRunner: DiscoveryRunner = {
  async runSearch(workspaceId, searchId) {
    const b = behaviour[searchId] ?? {};
    if (b.delayMs) await sleep(b.delayMs);
    if (b.none) return { found: 0, created: 0, updated: 0, errors: [], leads: [] };
    const rows = [
      { n: 1, score: 92, title: 'Senior Frontend Engineer', company: 'Acme' },
      { n: 2, score: 81, title: 'React Developer', company: 'Globex' },
      { n: 3, score: 40, title: 'Data Analyst', company: 'Initech' },
    ];
    const leads = [];
    for (const r of rows) {
      const externalId = `${searchId}-${r.n}`;
      const lead = await prisma.jobLead.upsert({
        where: { workspaceId_source_externalId: { workspaceId, source: 'REMOTIVE', externalId } },
        create: {
          workspaceId, searchId, source: 'REMOTIVE', externalId, url: `https://jobs.example.org/${externalId}`, title: r.title, company: r.company,
          location: 'Remote', remote: true, score: r.score,
          snippet: `${r.title} at ${r.company}. We build React and TypeScript products and want someone who cares about performance.`,
        },
        update: {},
      });
      leads.push({ id: lead.id, score: lead.score });
    }
    return { found: rows.length, created: rows.length, updated: 0, errors: [], leads };
  },
};

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await sleep(150);
  }
  throw new Error('timed out');
}

const finished = (runId: string) => waitFor(async () => {
  const r = await prisma.agentRun.findUnique({ where: { id: runId } });
  return r && ['DONE', 'NEEDS_REVIEW', 'FAILED', 'CANCELLED'].includes(r.status) ? r : null;
});

async function search(o: Partial<{ autoDraft: boolean; cvId: string | null; schedule: 'OFF' | 'DAILY' | 'WEEKLY'; lastRunAt: Date | null; createdById: string; workspaceId: string; name: string }> = {}) {
  const s = await prisma.savedSearch.create({
    data: {
      workspaceId: o.workspaceId ?? ws, name: o.name ?? 'Frontend roles', keywords: ['react'], sources: ['REMOTIVE'], boards: [],
      cvId: o.cvId === undefined ? cvId : o.cvId, minScore: 60, maxDrafts: 3, autoDraft: o.autoDraft ?? true,
      schedule: o.schedule ?? 'OFF', lastRunAt: o.lastRunAt ?? null, createdById: o.createdById ?? ownerId,
    },
  });
  return s.id;
}

beforeAll(async () => {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  process.env.AGENT_SCHEDULER = 'off';
  const mod = await Test.createTestingModule({ imports: [AppModule, AgentModule] })
    .overrideProvider(DISCOVERY_RUNNER).useValue(fakeRunner)
    .compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  agent = app.get(AgentService);
  mailQueue = app.get<Queue>(getQueueToken('mail'));
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');

  const o = await signup(app, 'Agent Owner', 'agent-owner@agent.test');
  owner = o.a;
  ws = o.ws;
  ownerId = o.me.user.id;
  await setPlan(prisma, ws, 'PRO');
  member = (await signup(app, 'Agent Member', 'agent-member@agent.test')).a;
  const v = await signup(app, 'Agent Viewer', 'agent-viewer@agent.test');
  viewer = v.a;
  viewerId = v.me.user.id;
  await addMember(prisma, ws, 'agent-member@agent.test', 'MEMBER');
  await addMember(prisma, ws, 'agent-viewer@agent.test', 'VIEWER');
  const cv = await prisma.cv.create({ data: { workspaceId: ws, title: 'Main CV', createdById: ownerId } });
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: sample(), createdById: ownerId } });
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 2, content: sample(), createdById: ownerId, note: 'latest' } });
  cvId = cv.id;
});

afterAll(async () => {
  delete process.env.AGENT_SCHEDULER;
  await app?.close();
});

describe('manual runs', () => {
  it('with autoDraft, drafts applications with cover letters and stops at DRAFT for review', async () => {
    const sid = await search();
    const res = await member.post(base()).set(H).send({ searchId: sid }).expect(201);
    expect(res.body).toMatchObject({ status: 'QUEUED', trigger: 'MANUAL', searchId: sid });
    const run = await finished(res.body.id);
    expect(run).toMatchObject({ status: 'NEEDS_REVIEW', leadsFound: 3, applicationsDrafted: 2, usedAi: false });

    const detail = await member.get(`${base()}/${run.id}`).expect(200);
    expect(detail.body.steps.map((s: { kind: string; status: string }) => `${s.kind}:${s.status}`)).toEqual(['discover:ok', 'shortlist:ok', 'draft:ok', 'notify:ok']);
    expect(detail.body.applications).toHaveLength(2);
    expect(detail.body.applications.map((a: { job: { company: string } }) => a.job.company)).toEqual(['Acme', 'Globex']);

    const apps = await prisma.application.findMany({ where: { agentRunId: run.id } });
    const latest = await prisma.cvVersion.findFirstOrThrow({ where: { cvId, number: 2 } });
    for (const a of apps) {
      expect(a).toMatchObject({ status: 'DRAFT', cvVersionId: latest.id, coverSource: 'TEMPLATE', approvedById: null, submittedAt: null });
      expect(a.coverLetter?.length).toBeGreaterThan(50);
    }
    const leads = await prisma.jobLead.findMany({ where: { searchId: sid }, orderBy: { score: 'desc' } });
    expect(leads.map((l) => l.status)).toEqual(['IMPORTED', 'IMPORTED', 'NEW']);
    expect((await prisma.jobPosting.findMany({ where: { workspaceId: ws, source: 'DISCOVERY' } })).length).toBe(2);
    expect(await prisma.savedSearch.findUnique({ where: { id: sid } })).toMatchObject({ lastRunAt: expect.any(Date) });
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'agent.run_started', target: run.id } })).toBe(1);
  });

  it('emails owners, admins and the person who started it, with a link to the run', async () => {
    const run = await prisma.agentRun.findFirstOrThrow({ where: { workspaceId: ws, status: 'NEEDS_REVIEW' } });
    const jobs = await mailQueue.getJobs(['waiting', 'active', 'completed', 'delayed', 'failed']);
    const mine = jobs.filter((j) => j?.data?.text?.includes(`/agent/runs/${run.id}`));
    expect(mine.map((j) => j.data.to).sort()).toEqual(['agent-member@agent.test', 'agent-owner@agent.test']);
    expect(mine[0].data.subject).toMatch(/2 drafts to review/);
    expect(mine[0].data.html).not.toMatch(/applied|submitted/i);
  });

  it('a rerun reuses imported jobs instead of duplicating them', async () => {
    const sid = await search({ name: 'Rerun' });
    const a = await finished((await member.post(base()).set(H).send({ searchId: sid }).expect(201)).body.id);
    const b = await finished((await member.post(base()).set(H).send({ searchId: sid }).expect(201)).body.id);
    expect(a.applicationsDrafted).toBe(2);
    expect(b).toMatchObject({ status: 'DONE', applicationsDrafted: 0 }); // the leads are IMPORTED now
  });

  it('with autoDraft off, finds leads but drafts nothing (DONE)', async () => {
    const sid = await search({ autoDraft: false, name: 'Browse only' });
    const res = await member.post(base()).set(H).send({ searchId: sid }).expect(201);
    const run = await finished(res.body.id);
    expect(run).toMatchObject({ status: 'DONE', leadsFound: 3, applicationsDrafted: 0 });
    expect(await prisma.application.count({ where: { agentRunId: run.id } })).toBe(0);
    const steps = await prisma.agentStep.findMany({ where: { runId: run.id }, orderBy: { idx: 'asc' } });
    expect(steps.find((s) => s.kind === 'draft')).toMatchObject({ status: 'skipped', message: expect.stringMatching(/Auto-draft is off/) });
  });

  it('when nothing is found, skips the email and finishes DONE', async () => {
    const sid = await search({ name: 'Empty' });
    behaviour[sid] = { none: true };
    const run = await finished((await member.post(base()).set(H).send({ searchId: sid }).expect(201)).body.id);
    expect(run.status).toBe('DONE');
    const notify = await prisma.agentStep.findFirstOrThrow({ where: { runId: run.id, kind: 'notify' } });
    expect(notify.status).toBe('skipped');
  });

  it('only one active run per search (409)', async () => {
    const sid = await search({ name: 'Slow' });
    behaviour[sid] = { delayMs: 1500 };
    const first = await member.post(base()).set(H).send({ searchId: sid }).expect(201);
    await owner.post(base()).set(H).send({ searchId: sid }).expect(409);
    await finished(first.body.id);
  });

  it('cancel stops a running run before it drafts', async () => {
    const sid = await search({ name: 'To cancel' });
    behaviour[sid] = { delayMs: 1500 };
    const res = await member.post(base()).set(H).send({ searchId: sid }).expect(201);
    const c = await member.post(`${base()}/${res.body.id}/cancel`).set(H).expect(200);
    expect(c.body.status).toBe('CANCELLED');
    await sleep(2500);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(run.status).toBe('CANCELLED');
    expect(await prisma.application.count({ where: { agentRunId: run.id } })).toBe(0);
    await member.post(`${base()}/${res.body.id}/cancel`).set(H).expect(409);
  });

  it('lists runs with pagination and this month\'s usage', async () => {
    const res = await viewer.get(`${base()}?page=1&pageSize=2`).expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBeGreaterThanOrEqual(6);
    expect(res.body.usage).toEqual({ used: res.body.total, limit: 120 });
  });
});

describe('guard rails', () => {
  it('no application drafted by the agent is ever past DRAFT', async () => {
    const statuses = await prisma.application.findMany({ where: { agentRunId: { not: null } }, select: { status: true } });
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((a) => a.status === 'DRAFT')).toBe(true);
  });

  it('viewers can read but not start or cancel (403); other workspaces get 404', async () => {
    const sid = await search({ name: 'Guarded' });
    await viewer.post(base()).set(H).send({ searchId: sid }).expect(403);
    const run = await prisma.agentRun.findFirstOrThrow({ where: { workspaceId: ws } });
    await viewer.get(`${base()}/${run.id}`).expect(200);
    await viewer.post(`${base()}/${run.id}/cancel`).set(H).expect(403);

    const other = await signup(app, 'Other Owner', 'agent-other@agent.test');
    await other.a.get(base()).expect(404);
    await other.a.get(`/api/workspaces/${other.ws}/agent/runs/${run.id}`).expect(404);
    await other.a.post(`/api/workspaces/${other.ws}/agent/runs`).set(H).send({ searchId: sid }).expect(404);
    await member.post(base()).set(H).send({ searchId: 'nope' }).expect(404);
    await member.post(base()).set(H).send({}).expect(400);
  });

  it('FREE workspaces get 402 on the 5th run of the month', async () => {
    const f = await signup(app, 'Free Owner', 'agent-free@agent.test');
    const sid = await search({ workspaceId: f.ws, createdById: f.me.user.id, cvId: null, name: 'Free search' });
    await prisma.agentRun.createMany({ data: Array.from({ length: 4 }, () => ({ workspaceId: f.ws, searchId: sid, trigger: 'MANUAL' as const, status: 'DONE' as const })) });
    const res = await f.a.post(`/api/workspaces/${f.ws}/agent/runs`).set(H).send({ searchId: sid }).expect(402);
    expect(res.body.message).toMatch(/4 agent runs/);
  });
});

describe('scheduler', () => {
  it('a tick enqueues due scheduled searches only, once per day', async () => {
    const day = 24 * 3_600_000;
    const due = await search({ schedule: 'DAILY', lastRunAt: new Date(Date.now() - day - 60_000), name: 'Due daily', autoDraft: false });
    const fresh = await search({ schedule: 'DAILY', lastRunAt: new Date(Date.now() - 3_600_000), name: 'Ran recently' });
    const weekly = await search({ schedule: 'WEEKLY', lastRunAt: new Date(Date.now() - 2 * day), name: 'Weekly not due' });
    const off = await search({ schedule: 'OFF', name: 'Off' });

    const created = await agent.tick();
    const runs = await prisma.agentRun.findMany({ where: { id: { in: created } } });
    expect(runs.map((r) => r.searchId)).toEqual([due]);
    expect(runs[0]).toMatchObject({ trigger: 'SCHEDULE', triggeredById: null, queueJobId: `run:${due}:${new Date().toISOString().slice(0, 10)}` });
    for (const s of [fresh, weekly, off]) expect(await prisma.agentRun.count({ where: { searchId: s } })).toBe(0);

    await finished(runs[0].id);
    // lastRunAt moved, and the day's job id is taken: a second tick adds nothing for this search.
    await prisma.savedSearch.update({ where: { id: due }, data: { lastRunAt: new Date(Date.now() - day - 60_000) } });
    const again = await agent.tick();
    expect(await prisma.agentRun.count({ where: { id: { in: again }, searchId: due } })).toBe(0);
    await prisma.savedSearch.updateMany({ where: { id: { in: [due, fresh, weekly] } }, data: { schedule: 'OFF' } });
  });

  it('a scheduled run whose owner cannot draft skips drafting with a reason', async () => {
    const sid = await search({ schedule: 'DAILY', createdById: viewerId, name: 'Viewer owned' });
    const [id] = await agent.tick();
    const run = await finished(id);
    expect(run).toMatchObject({ searchId: sid, status: 'DONE', applicationsDrafted: 0 });
    const draft = await prisma.agentStep.findFirstOrThrow({ where: { runId: id, kind: 'draft' } });
    expect(draft).toMatchObject({ status: 'skipped', message: expect.stringMatching(/VIEWER/) });
    await prisma.savedSearch.update({ where: { id: sid }, data: { schedule: 'OFF' } });
  });
});
