// Autopilot end to end: bdjobs + LinkedIn/Facebook/X (web search) + mailbox alerts → leads → the agent tailors the CV
// for weak matches → approval → email application from the user's own mailbox. Also bKash Pro payments.
// Every network edge is faked: job APIs, web search, IMAP/SMTP and the browser. Nothing leaves this machine.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AiService } from '../src/ai/ai.service';
import { APPLY_SUBMITTER, type ApplySubmitter } from '../src/apply/submitter';
import { AppModule } from '../src/app.module';
import { sample } from '../src/cv/cv.fixture';
import { DiscoveryHttp, HttpStatusError } from '../src/discovery/http';
import { bdjobsDetail, bdjobsSearch } from '../src/discovery/fixtures';
import { BDJOBS_DETAIL, BDJOBS_SEARCH } from '../src/discovery/sources/adapters';
import { SocialSearchAdapter } from '../src/discovery/sources/social';
import { SOCIAL_SEARCH } from '../src/discovery/sources/types';
import { MAIL_TRANSPORT, type MailTransport } from '../src/mailbox/mailbox.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
type Agent = Awaited<ReturnType<typeof signup>>['a'];
let owner: Agent, member: Agent, root: Agent;
let ws: string, ownerId: string, cvId: string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { const v = await fn(); if (v) return v; await sleep(150); }
  throw new Error('timed out');
}
const base = () => `/api/workspaces/${ws}`;

// bdjobs: two React jobs; the first takes CVs by email. Only "react" is answered.
const http = {
  getJson: jest.fn(async (url: string) => {
    if (url === `${BDJOBS_SEARCH}?keyword=react&pg=1`) return bdjobsSearch;
    if (url === `${BDJOBS_DETAIL}?jobId=1562428`) return bdjobsDetail;
    throw new HttpStatusError(404);
  }),
  getText: jest.fn(async () => { throw new HttpStatusError(404); }),
};
const searches: string[] = [];
const web = async (_c: unknown, q: string) => {
  searches.push(q);
  if (q.startsWith('site:linkedin.com')) return [{ title: 'React Developer - Pathao - Dhaka | LinkedIn', url: 'https://bd.linkedin.com/jobs/view/react-developer-at-pathao-4000000001?trk=x', snippet: 'React and TypeScript role, Dhaka' }];
  if (q.startsWith('site:facebook.com')) return [{ title: 'Hiring React developer', url: 'https://www.facebook.com/groups/devjobsbd/posts/1234567890/', snippet: "We're hiring a React developer, send CV" }];
  return [{ title: 'Acme on X: "Hiring React engineer (remote)"', url: 'https://x.com/acme/status/1999999999999', snippet: 'Hiring React engineer, remote' }];
};
const sent: Parameters<MailTransport['send']>[1][] = [];
let verifyFails = false;
const transport: MailTransport = {
  async verify() { if (verifyFails) throw Object.assign(new Error('Invalid credentials'), { responseText: 'AUTHENTICATIONFAILED' }); },
  async alerts() {
    return [{ id: 'box:7', from: 'LinkedIn <jobalerts-noreply@linkedin.com>', subject: 'React Engineer at Chaldal', text: 'https://www.linkedin.com/comm/jobs/view/4111111111', date: new Date() }];
  },
  async send(_c, m) { sent.push(m); return '<abc@mail.test>'; },
};
const pdf: ApplySubmitter = { async submit() { return { status: 'NEEDS_USER', message: 'not used' }; }, async resumePdf() { return Buffer.from('%PDF-1.4 cv'); } };

beforeAll(async () => {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  process.env.AGENT_SCHEDULER = 'off';
  process.env.WEB_SEARCH_URL = 'http://search.test';
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DiscoveryHttp).useValue(http)
    .overrideProvider(SOCIAL_SEARCH).useValue((s: 'LINKEDIN' | 'FACEBOOK' | 'X') => new SocialSearchAdapter(s, web))
    .overrideProvider(MAIL_TRANSPORT).useValue(transport)
    .overrideProvider(APPLY_SUBMITTER).useValue(pdf)
    .compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  jest.spyOn(app.get(AiService), 'engineFor').mockReturnValue(null); // rules only: no AI tokens in tests
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');
  const o = await signup(app, 'Auto Owner', 'auto-owner@auto.test');
  owner = o.a; ws = o.ws; ownerId = o.me.user.id;
  await setPlan(prisma, ws, 'PRO');
  member = (await signup(app, 'Auto Member', 'auto-member@auto.test')).a;
  await addMember(prisma, ws, 'auto-member@auto.test', 'MEMBER');
  root = (await signup(app, 'Root', 'root@auto.test')).a;
  await prisma.user.update({ where: { email: 'root@auto.test' }, data: { isSuperAdmin: true } });
  const cv = await prisma.cv.create({ data: { workspaceId: ws, title: 'Main CV', createdById: ownerId } });
  cvId = cv.id;
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: sample(), createdById: ownerId } });
});
afterAll(async () => {
  delete process.env.AGENT_SCHEDULER;
  delete process.env.WEB_SEARCH_URL;
  await app?.close();
});

describe('mailbox connection', () => {
  it('logs in once when saved; a wrong app password shows up right away; secrets never come back', async () => {
    await owner.post(`${base()}/connections`).set(H).send({ platform: 'EMAIL', label: 'Work mail', username: 'me@company.test', secret: 'x' }).expect(400);
    verifyFails = true;
    const bad = await owner.post(`${base()}/connections`).set(H).send({ platform: 'EMAIL', label: 'Gmail', username: 'auto.owner@gmail.com', secret: 'wrong-app-password' }).expect(201);
    expect(bad.body).toMatchObject({ status: 'NEEDS_ATTENTION', hasSecret: true });
    expect(bad.body.issues[0]).toMatch(/app password/);
    expect(JSON.stringify(bad.body)).not.toMatch(/wrong-app-password/);
    verifyFails = false;
    const ok = await owner.post(`${base()}/connections/${bad.body.id}/secret`).set(H).send({ secret: 'abcd efgh ijkl mnop' }).expect(200);
    expect(ok.body).toMatchObject({ status: 'CONNECTED', issues: [] });
    await member.post(`${base()}/connections`).set(H).send({ platform: 'EMAIL', label: 'x', username: 'm@gmail.com', secret: 'y' }).expect(403);
  });
});

describe('autopilot: find, tailor, approve, email', () => {
  let runId: string;
  it('finds jobs on bdjobs, LinkedIn, Facebook, X and mailbox alerts in one run', async () => {
    const s = await owner.post(`${base()}/saved-searches`).set(H).send({
      name: 'React BD', keywords: ['react'], sources: ['BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'EMAIL_ALERTS'], cvId, minScore: 60,
      autoDraft: true, maxDrafts: 6, autoTailor: true, autoRequestApproval: true, autoSubmit: true,
    }).expect(201);
    expect(s.body).toMatchObject({ autoTailor: true, sources: ['BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'EMAIL_ALERTS'] });
    const start = await owner.post(`${base()}/agent/runs`).set(H).send({ searchId: s.body.id }).expect(201);
    runId = start.body.id;
    const run = await waitFor(async () => {
      const r = await prisma.agentRun.findUnique({ where: { id: runId } });
      return r && ['DONE', 'NEEDS_REVIEW', 'FAILED'].includes(r.status) ? r : null;
    }, 30000);
    expect(run.status).toBe('NEEDS_REVIEW');
    const leads = await prisma.jobLead.findMany({ where: { workspaceId: ws } });
    expect(new Set(leads.map((l) => l.source))).toEqual(new Set(['BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'EMAIL_ALERTS']));
    expect(leads.find((l) => l.externalId === '1562428')).toMatchObject({ applyEmail: 'jobs@yemico.test', url: 'https://bdjobs.com/h/details/1562428' });
    expect(leads.find((l) => l.source === 'LINKEDIN')!.url).toBe('https://bd.linkedin.com/jobs/view/react-developer-at-pathao-4000000001');
    expect(searches.some((q) => q.startsWith('site:linkedin.com/jobs/view "react"'))).toBe(true);
  });

  it('weak matches get a CV version tailored to the job; facts stay the same; each waits for approval', async () => {
    const draft = await prisma.agentStep.findFirstOrThrow({ where: { runId, kind: 'draft' } });
    expect(draft.message).toMatch(/tailored to the job/);
    const apps = await prisma.application.findMany({ where: { agentRunId: runId }, include: { job: true } });
    expect(apps.length).toBeGreaterThan(0);
    expect(apps.every((a) => a.status === 'PENDING_APPROVAL' && a.approvedById === null)).toBe(true);
    const tailored = apps.filter((a) => a.baseScore != null);
    expect(tailored.length).toBeGreaterThan(0);
    const versions = await prisma.cvVersion.findMany({ where: { cvId }, orderBy: { number: 'asc' } });
    expect(versions.length).toBe(1 + tailored.length);
    const v = versions.find((x) => x.id === tailored[0].cvVersionId)!;
    expect(v).toMatchObject({ source: 'RULES_TAILORED' });
    const before = sample();
    const after = v.content as typeof before;
    expect(after.experience.map((e) => [e.company, e.title, e.start, e.end])).toEqual(before.experience.map((e) => [e.company, e.title, e.start, e.end]));
    expect([...after.skills].sort()).toEqual([...before.skills].sort());
  });

  it('after an owner approves, the agent emails the CV to the address in the ad, from the user’s own mailbox', async () => {
    const a = (await prisma.application.findMany({ where: { agentRunId: runId }, include: { job: true } })).find((x) => x.job.applyEmail === 'jobs@yemico.test');
    expect(a).toBeDefined();
    // The UI decides whether to offer "Apply for me" from the job's email, so the list carries it.
    const list = await owner.get(`${base()}/applications`).expect(200);
    expect(list.body.find((x: { id: string }) => x.id === a!.id).job.applyEmail).toBe('jobs@yemico.test');
    await member.post(`${base()}/applications/${a!.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(403);
    expect(sent).toHaveLength(0);
    await owner.post(`${base()}/applications/${a!.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
    const done = await waitFor(async () => {
      const x = await prisma.application.findUnique({ where: { id: a!.id } });
      return x && ['DONE', 'NEEDS_USER', 'FAILED'].includes(x.submitState ?? '') ? x : null;
    });
    expect(done).toMatchObject({ submitState: 'DONE', status: 'SUBMITTED' });
    expect(done.submitMessage).toMatch(/Emailed your CV .* to jobs@yemico.test from auto\.owner@gmail\.com/);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'jobs@yemico.test', attachment: { filename: 'Ayesha Rahman - CV.pdf' } });
    expect(sent[0].subject).toMatch(/^Application for Frontend Engineer, Next\.js \/ React - Ayesha Rahman$/);
    expect(sent[0].text).toContain(a!.coverLetter!.trim());
  });
});

describe('bKash Pro payment', () => {
  it('owner submits a TrxID; nothing changes until a super admin approves; a TrxID works once', async () => {
    await setPlan(prisma, ws, 'FREE');
    const pricing = await owner.get('/api/public/pricing').expect(200);
    expect(pricing.body.bkash).toMatchObject({ number: '01770930936', priceBdt: 499 });
    await member.post(`${base()}/billing/bkash`).set(H).send({ payerNumber: '01711000000', trxId: '9AB1CD2EFG' }).expect(403);
    await owner.post(`${base()}/billing/bkash`).set(H).send({ payerNumber: '12345', trxId: '9AB1CD2EFG' }).expect(400);
    const r = await owner.post(`${base()}/billing/bkash`).set(H).send({ payerNumber: '+880 1711-000000', trxId: '9ab1cd2efg' }).expect(201);
    expect(r.body).toMatchObject({ paymentMethod: 'BKASH', payerNumber: '01711000000', trxId: '9AB1CD2EFG', amount: 499, status: 'PENDING' });
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).plan).toBe('FREE');
    await owner.post(`${base()}/billing/bkash`).set(H).send({ payerNumber: '01711000000', trxId: 'ZZZ1CD2EFG' }).expect(409); // one pending at a time

    const list = await root.get('/api/admin/billing/requests?status=PENDING').expect(200);
    expect(list.body[0]).toMatchObject({ trxId: '9AB1CD2EFG', payerNumber: '01711000000', amount: 499 });
    await owner.post(`/api/admin/billing/requests/${r.body.id}/approve`).set(H).expect(403);
    await root.post(`/api/admin/billing/requests/${r.body.id}/approve`).set(H).expect(200);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).plan).toBe('PRO');

    await setPlan(prisma, ws, 'FREE');
    await owner.post(`${base()}/billing/bkash`).set(H).send({ payerNumber: '01711000000', trxId: '9AB1CD2EFG' }).expect(409); // reused TrxID
    const stats = await root.get('/api/admin/stats').expect(200);
    expect(stats.body).toMatchObject({ revenueBdt: 499, pendingPayments: 0 });
    expect(stats.body.leadsBySource.map((x: { source: string }) => x.source)).toEqual(expect.arrayContaining(['BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'EMAIL_ALERTS']));
  });
});
