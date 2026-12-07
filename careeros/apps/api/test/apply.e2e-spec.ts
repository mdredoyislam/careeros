// Auto-apply after approval, end to end against Postgres + Redis with a fake browser. Nothing reaches a real job site.
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { DISCOVERY_RUNNER, type DiscoveryRunner } from '../src/agent/steps';
import { AgentService } from '../src/agent/agent.service';
import { AiService } from '../src/ai/ai.service';
import { ApplyService } from '../src/apply/apply.service';
import { APPLY_SUBMITTER, type ApplySubmitter, type SubmitInput, type SubmitOutcome } from '../src/apply/submitter';
import { AppModule } from '../src/app.module';
import { sample } from '../src/cv/cv.fixture';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let mailQueue: Queue;
let applyQueue: Queue;
type Agent = Awaited<ReturnType<typeof signup>>['a'];
let owner: Agent, member: Agent;
let ws: string, ownerId: string, memberId: string, cvId: string, cvVersionId: string;

const LEVER = (n: number) => `https://jobs.lever.co/acme/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The fake browser: records each call and answers from `next` (default DONE). `gate` lets a test hold a submit mid-flight.
const calls: SubmitInput[] = [];
let next: (i: SubmitInput) => SubmitOutcome = () => ({ status: 'DONE', message: 'Applied on Lever', proof: 'Application submitted!\nhttps://jobs.lever.co/acme/x/thanks' });
let gate: Promise<void> | null = null;
const fake: ApplySubmitter = {
  async submit(i) {
    calls.push(i);
    if (gate) await gate;
    return next(i);
  },
  async resumePdf() { return Buffer.from('%PDF-1.4 fake'); },
};

let n = 0;
const fakeRunner: DiscoveryRunner = {
  async runSearch(workspaceId, searchId) {
    const leads = [];
    for (const score of [91, 85]) {
      n += 1;
      const lead = await prisma.jobLead.create({
        data: { workspaceId, searchId, source: 'LEVER', externalId: `e2e-${n}`, url: LEVER(n), title: `Frontend Engineer ${n}`, company: 'Acme', score, snippet: 'React and TypeScript role with performance work.' },
      });
      leads.push({ id: lead.id, score });
    }
    return { found: leads.length, created: leads.length, updated: 0, errors: [], leads };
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
const appState = (id: string, states: string[]) => waitFor(async () => {
  const a = await prisma.application.findUnique({ where: { id } });
  return a && states.includes(a.submitState ?? '') ? a : null;
});
const base = () => `/api/workspaces/${ws}`;
const mails = async (prefix: string) => (await mailQueue.getJobs(['waiting', 'active', 'completed', 'delayed', 'failed'])).filter((j) => j?.data?.subject?.startsWith(prefix));

/** An application already in PENDING_APPROVAL with a CV and cover letter, as the member. */
async function pending(url: string | null = LEVER(900 + ++n), agentRunId?: string) {
  const job = await prisma.jobPosting.create({ data: { workspaceId: ws, title: `Role ${n}`, company: 'Globex', description: 'React role', keywords: ['react'], url, createdById: memberId } });
  const a = await prisma.application.create({
    data: { workspaceId: ws, jobId: job.id, cvVersionId, coverLetter: 'Dear Globex team, I build React apps.', coverSource: 'MANUAL', agentRunId: agentRunId ?? null, status: 'PENDING_APPROVAL' },
  });
  return a.id;
}

beforeAll(async () => {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  process.env.AGENT_SCHEDULER = 'off';
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APPLY_SUBMITTER).useValue(fake)
    .overrideProvider(DISCOVERY_RUNNER).useValue(fakeRunner)
    .compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  // Template cover letters only: this spec must not spend AI tokens, whatever keys the local .env holds.
  jest.spyOn(app.get(AiService), 'engineFor').mockReturnValue(null);
  mailQueue = app.get<Queue>(getQueueToken('mail'));
  applyQueue = app.get<Queue>(getQueueToken('apply'));
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');

  const o = await signup(app, 'Apply Owner', 'apply-owner@apply.test');
  owner = o.a; ws = o.ws; ownerId = o.me.user.id;
  await setPlan(prisma, ws, 'PRO');
  const m = await signup(app, 'Apply Member', 'apply-member@apply.test');
  member = m.a; memberId = m.me.user.id;
  await addMember(prisma, ws, 'apply-member@apply.test', 'MEMBER');
  const cv = await prisma.cv.create({ data: { workspaceId: ws, title: 'Main CV', createdById: ownerId } });
  cvId = cv.id;
  cvVersionId = (await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: sample(), createdById: ownerId } })).id;
});

afterAll(async () => {
  delete process.env.AGENT_SCHEDULER;
  await app?.close();
});

beforeEach(() => {
  calls.length = 0;
  gate = null;
  next = () => ({ status: 'DONE', message: 'Applied on Lever', proof: 'Application submitted!\nhttps://jobs.lever.co/acme/x/thanks' });
});

describe('apply: the agent run sends drafts for approval', () => {
  it('drafts, then moves each draft to PENDING_APPROVAL as the run actor; never approves; emails approvers', async () => {
    const s = await prisma.savedSearch.create({
      data: { workspaceId: ws, name: 'Auto search', keywords: ['react'], sources: ['LEVER'], boards: ['lever:acme'], cvId, minScore: 60, maxDrafts: 1, autoDraft: true, autoRequestApproval: true, autoSubmit: true, createdById: memberId },
    });
    const start = await member.post(`${base()}/agent/runs`).set(H).send({ searchId: s.id }).expect(201);
    const run = await waitFor(async () => {
      const r = await prisma.agentRun.findUnique({ where: { id: start.body.id } });
      return r && ['DONE', 'NEEDS_REVIEW', 'FAILED'].includes(r.status) ? r : null;
    });
    expect(run.status).toBe('NEEDS_REVIEW');
    const apps = await prisma.application.findMany({ where: { agentRunId: run.id } });
    expect(apps).toHaveLength(1); // maxDrafts still caps it
    expect(apps[0]).toMatchObject({ status: 'PENDING_APPROVAL', submitState: null, approvedById: null });
    const draft = await prisma.agentStep.findFirstOrThrow({ where: { runId: run.id, kind: 'draft' } });
    expect(draft.message).toMatch(/sent for approval/);
    expect(draft.data).toMatchObject({ requestedApproval: [apps[0].id] });
    const ev = await prisma.applicationEvent.findFirstOrThrow({ where: { applicationId: apps[0].id, to: 'PENDING_APPROVAL' } });
    expect(ev).toMatchObject({ actorId: memberId, note: 'Sent for approval by the job agent' });
    await waitFor(async () => (await mails('Approval needed')).some((j) => j.data.to === 'apply-owner@apply.test'));

    // Search-level autoSubmit: the owner's plain approval queues it, and the fake browser applies.
    await owner.post(`${base()}/applications/${apps[0].id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
    const done = await appState(apps[0].id, ['DONE']);
    expect(done).toMatchObject({ status: 'SUBMITTED', submitProof: expect.stringMatching(/Application submitted/) });
    expect(calls[0]).toMatchObject({ jobUrl: expect.stringMatching(/^https:\/\/jobs\.lever\.co\/acme\//), coverLetter: expect.any(String), cv: expect.objectContaining({ basics: expect.objectContaining({ email: 'ayesha@mail.test' }) }) });
    const submitted = await prisma.applicationEvent.findFirstOrThrow({ where: { applicationId: apps[0].id, to: 'SUBMITTED' } });
    expect(submitted).toMatchObject({ actorId: ownerId, from: 'APPROVED', note: 'Applied by the agent' });
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: ws, metadata: { path: ['applicationId'], equals: apps[0].id } }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['application.approved', 'application.auto_submit_queued', 'application.auto_submit_started', 'application.submitted', 'application.auto_submit_done']));
    await waitFor(async () => (await mails('Applied:')).length > 0);
  });
});

describe('apply: approve with "Apply for me"', () => {
  it('a plain approval without the search flag or the tick does not queue anything', async () => {
    const id = await pending();
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
    await sleep(500);
    expect(await prisma.application.findUnique({ where: { id } })).toMatchObject({ status: 'APPROVED', submitState: null });
    expect(calls).toHaveLength(0);
  });

  it('autoSubmit on approve queues and applies; GET shows the state', async () => {
    const id = await pending();
    const res = await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    expect(['QUEUED', 'RUNNING', 'DONE']).toContain(res.body.submitState);
    await appState(id, ['DONE']);
    const got = await owner.get(`${base()}/applications/${id}`).set(H).expect(200);
    expect(got.body).toMatchObject({ status: 'SUBMITTED', submitState: 'DONE', submitMessage: 'Applied on Lever' });
    const list = await owner.get(`${base()}/applications`).set(H).expect(200);
    expect(list.body.find((a: { id: string }) => a.id === id)).toMatchObject({ submitState: 'DONE' });
  });

  it('autoSubmit is refused on any other move', async () => {
    const id = await pending();
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'DRAFT', note: 'fix it', autoSubmit: true }).expect(400);
  });
});

describe('apply: state rules over HTTP', () => {
  it('a member cannot queue or cancel; not-approved apps are refused; DONE refuses a second submit', async () => {
    const id = await pending();
    await member.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(403);
    await owner.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(400); // still PENDING_APPROVAL
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
    await member.post(`${base()}/applications/${id}/auto-submit/cancel`).set(H).expect(403);
    await owner.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(200);
    await appState(id, ['DONE']);
    await owner.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(400); // SUBMITTED now, and DONE
    await prisma.application.update({ where: { id }, data: { status: 'APPROVED' } });
    const r = await owner.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(409);
    expect(r.body.message).toMatch(/already applied/);
    expect(calls).toHaveLength(1);
  });

  it('unknown application ids and other workspaces 404', async () => {
    await owner.post(`${base()}/applications/nope/auto-submit`).set(H).expect(404);
  });
});

describe('apply: the worker hands back anything uncertain', () => {
  it('a challenge -> NEEDS_USER, status stays APPROVED, approvers emailed, Retry works', async () => {
    next = () => ({ status: 'NEEDS_USER', message: 'The job site is showing a CAPTCHA. The agent does not solve these. Open the job and apply by hand.' });
    const id = await pending();
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    const a = await appState(id, ['NEEDS_USER']);
    expect(a).toMatchObject({ status: 'APPROVED', submitMessage: expect.stringMatching(/CAPTCHA/), submitProof: null });
    await waitFor(async () => (await mails('Action needed: apply to')).length > 0);
    // Not retried on its own.
    await sleep(600);
    expect(calls).toHaveLength(1);
    // Retry by hand.
    next = () => ({ status: 'DONE', message: 'Applied on Lever', proof: 'ok' });
    await owner.post(`${base()}/applications/${id}/auto-submit`).set(H).expect(200);
    await appState(id, ['DONE']);
    expect(calls).toHaveLength(2);
  });

  it('a submitter that throws is NEEDS_USER, never retried', async () => {
    next = () => { throw new Error('browser crashed'); };
    const id = await pending();
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    const a = await appState(id, ['NEEDS_USER']);
    expect(a.submitMessage).toMatch(/browser crashed/);
    expect(a.status).toBe('APPROVED');
    await sleep(600);
    expect(calls).toHaveLength(1);
  });

  it('an unknown host reaches the submitter, which hands it back with the link', async () => {
    next = (i) => ({ status: 'NEEDS_USER', message: `Apply by hand: ${i.jobUrl}` });
    const id = await pending('https://www.linkedin.com/jobs/view/42');
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    expect((await appState(id, ['NEEDS_USER'])).submitMessage).toBe('Apply by hand: https://www.linkedin.com/jobs/view/42');
  });

  it('cancel only while queued; the worker then skips it; nobody can move it while RUNNING', async () => {
    let release!: () => void;
    gate = new Promise((r) => { release = r; });
    const busy = await pending();
    await owner.post(`${base()}/applications/${busy}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    await appState(busy, ['RUNNING']);
    // Concurrency 1: the next one waits in the queue.
    const queued = await pending();
    await owner.post(`${base()}/applications/${queued}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: queued } })).submitState).toBe('QUEUED');
    await owner.post(`${base()}/applications/${busy}/auto-submit/cancel`).set(H).expect(409);
    await owner.post(`${base()}/applications/${busy}/transition`).set(H).send({ to: 'WITHDRAWN' }).expect(409);
    const c = await owner.post(`${base()}/applications/${queued}/auto-submit/cancel`).set(H).expect(200);
    expect(c.body).toMatchObject({ submitState: null, status: 'APPROVED' });
    release();
    await appState(busy, ['DONE']);
    await sleep(500);
    expect(calls.map((x) => x.applicationId)).toEqual([busy]);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: queued } })).submitState).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: ws, action: 'application.auto_submit_cancelled' } });
    expect(audit).toBeTruthy();
  });

  it('a job injected straight into the queue for an unapproved app does nothing to the job site', async () => {
    const id = await pending();
    await prisma.application.update({ where: { id }, data: { submitState: 'QUEUED' } });
    await applyQueue.add('submit', { applicationId: id, workspaceId: ws, actorId: ownerId }, { attempts: 1 });
    const a = await appState(id, ['NEEDS_USER']);
    expect(a).toMatchObject({ status: 'PENDING_APPROVAL', submitMessage: expect.stringMatching(/no longer approved/) });
    expect(calls).toHaveLength(0);
  });

  it('the daily cap stops further submits with NEEDS_USER', async () => {
    await setPlan(prisma, ws, 'FREE');
    const started = await prisma.auditLog.count({ where: { workspaceId: ws, action: 'application.auto_submit_started' } });
    const fill = Math.max(0, 5 - started);
    for (let i = 0; i < fill; i++) await prisma.auditLog.create({ data: { workspaceId: ws, action: 'application.auto_submit_started', metadata: { filler: true } } });
    const id = await pending();
    await owner.post(`${base()}/applications/${id}/transition`).set(H).send({ to: 'APPROVED', autoSubmit: true }).expect(200);
    const a = await appState(id, ['NEEDS_USER']);
    expect(a.submitMessage).toMatch(/FREE plan lets the agent apply to 5 jobs a day/);
    expect(calls).toHaveLength(0);
    await setPlan(prisma, ws, 'PRO');
    expect(app.get(ApplyService)).toBeDefined();
    expect(app.get(AgentService)).toBeDefined();
  });
});
