// Marketplace e2e: real API, DB, Redis and BullMQ; the browser (BROWSER_DRIVER), Gmail HTTP and OAuth tokens are fakes.
// Nothing here opens Chrome or talks to Upwork/Fiverr.
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { openSecret } from '../src/connections/platforms';
import { sample } from '../src/cv/cv.fixture';
import { configureApp } from '../src/main';
import { BROWSER_DRIVER, type BrowserDriver } from '../src/marketplace/driver';
import * as F from '../src/marketplace/fixtures';
import { parseUpworkSearch } from '../src/marketplace/sites/upwork';
import { AmbiguousSubmitError, NeedsUserError, type LoginHelpers, type Verification } from '../src/marketplace/sites/common';
import { MarketHttp } from '../src/marketplace/verification.service';
import { OAUTH_TOKENS, type OAuthTokens } from '../src/oauth/tokens.contract';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, setPlan, signup } from './helpers';

type Agent = Awaited<ReturnType<typeof signup>>['a'];
let app: INestApplication;
let prisma: PrismaService;
let mailQueue: Queue;
let key: string;
let owner: Agent;
let admin: Agent;
let member: Agent;
let viewer: Agent;
let ws: string;
let ownerId: string;
let upworkId: string;
let fiverrId: string;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base = () => `/api/workspaces/${ws}/marketplace`;
const STATE = JSON.stringify({ cookies: [{ name: 'master_access_token', value: 'cookie-secret-123', domain: '.upwork.com', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], origins: [] });

// ---- fakes ----
const calls: { method: string; state: string | null; payload?: unknown; code?: Verification; password?: string | null }[] = [];
const behaviour: { submit?: 'ok' | 'captcha' | 'ambiguous' | 'crash' | 'needs-code'; interactive?: 'ok' | 'timeout'; delayMs?: number } = {};
const fakeDriver: BrowserDriver = {
  async interactive(_site, o) {
    calls.push({ method: 'interactive', state: o.storageState });
    if (behaviour.interactive === 'timeout') throw new NeedsUserError('Timed out waiting for you to sign in to Upwork. Nothing was saved.');
    return STATE;
  },
  async searchUpwork(state, query, h) {
    calls.push({ method: 'search', state, payload: query, password: h.credentials()?.password ?? null });
    return { value: parseUpworkSearch(F.upworkSearch), storageState: STATE };
  },
  async submitProposal(state, p, h: LoginHelpers) {
    if (behaviour.delayMs) await sleep(behaviour.delayMs);
    const b = behaviour.submit ?? 'ok';
    const entry: (typeof calls)[number] = { method: 'submitProposal', state, payload: p };
    calls.push(entry);
    if (b === 'needs-code') entry.code = await h.waitForCode(new Date(Date.now() - 1000));
    if (b === 'captcha') throw new NeedsUserError('The site is showing a CAPTCHA. Use "Open browser to fix", complete it yourself, then retry.', Buffer.from('png-bytes'));
    if (b === 'ambiguous') throw new AmbiguousSubmitError('Upwork did not confirm the proposal. Check your Upwork proposals before retrying.');
    if (b === 'crash') throw new Error('Target page, context or browser has been closed');
    return { value: { url: 'https://www.upwork.com/ab/proposals/1234567890' }, storageState: STATE };
  },
  async updateGig(state, p) {
    calls.push({ method: 'updateGig', state, payload: p });
    return { value: { url: 'https://www.fiverr.com/rina_dev/react-dashboard' }, storageState: STATE };
  },
  async updateProfile(state, u) {
    calls.push({ method: 'updateProfile', state, payload: u });
    if (behaviour.submit === 'ambiguous') throw new AmbiguousSubmitError(`${u.site === 'UPWORK' ? 'Upwork' : 'Fiverr'} did not confirm the change. Check your profile before retrying.`);
    return { value: { url: u.site === 'UPWORK' ? 'https://www.upwork.com/freelancers/~01abcdef1234567890' : 'https://www.fiverr.com/rina_dev' }, storageState: STATE };
  },
};

const gmailMsgs: Record<string, unknown>[] = [];
const fakeHttp = {
  async getJson(url: string) {
    if (/messages\?/.test(url)) return { status: 200, json: { messages: gmailMsgs.map((m) => ({ id: m.id })) } };
    const id = url.match(/messages\/([\w-]+)/)?.[1];
    return { status: 200, json: gmailMsgs.find((m) => m.id === id) ?? {} };
  },
};
const fakeTokens: OAuthTokens = {
  async accessToken() {
    return { token: 'gmail-access', provider: 'GOOGLE', externalId: 'sub', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] };
  },
};

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error('timed out');
}
const settled = (id: string) => waitFor(async () => {
  const t = await prisma.marketTask.findUnique({ where: { id } });
  return t && ['DONE', 'FAILED', 'NEEDS_USER', 'CANCELLED'].includes(t.status) ? t : null;
});

async function lead(externalId = `~02${Math.random().toString().slice(2, 20)}`) {
  return prisma.jobLead.create({
    data: {
      workspaceId: ws, source: 'UPWORK', externalId, url: `https://www.upwork.com/jobs/${externalId}`, title: 'React dashboard for fintech',
      company: 'Upwork client', remote: true, snippet: 'We need React and TypeScript for a merchant dashboard; performance matters.',
    },
  });
}

/** A proposal drafted, requested and approved: ready to run. */
async function approvedProposal() {
  const l = await lead();
  const t = (await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(201)).body;
  await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
  await admin.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
  return t.id as string;
}

beforeAll(async () => {
  // Drafting must take the deterministic, CV-only template here regardless of the developer's AI setup.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.FREE_AI_MODEL;
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.MARKET_STEP_DELAY_MS = '0';
  process.env.MARKET_CODE_WAIT_MS = '300';
  process.env.MARKET_CODE_POLL_MS = '50';
  process.env.MARKET_SCREENSHOT_DIR = `/tmp/careeros-mkt-e2e-${process.pid}`;
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(BROWSER_DRIVER).useValue(fakeDriver)
    .overrideProvider(MarketHttp).useValue(fakeHttp)
    .overrideProvider(OAUTH_TOKENS).useValue(fakeTokens)
    .compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  mailQueue = app.get<Queue>(getQueueToken('mail'));
  key = app.get(ConfigService).get<string>('ENCRYPTION_KEY')!;
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');

  const o = await signup(app, 'Mkt Owner', 'mkt-owner@mkt.test');
  owner = o.a;
  ws = o.ws;
  ownerId = o.me.user.id;
  await setPlan(prisma, ws, 'PRO');
  admin = (await signup(app, 'Mkt Admin', 'mkt-admin@mkt.test')).a;
  member = (await signup(app, 'Mkt Member', 'mkt-member@mkt.test')).a;
  viewer = (await signup(app, 'Mkt Viewer', 'mkt-viewer@mkt.test')).a;
  await addMember(prisma, ws, 'mkt-admin@mkt.test', 'ADMIN');
  await addMember(prisma, ws, 'mkt-member@mkt.test', 'MEMBER');
  await addMember(prisma, ws, 'mkt-viewer@mkt.test', 'VIEWER');

  const cv = await prisma.cv.create({ data: { workspaceId: ws, title: 'Main CV', createdById: ownerId } });
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: sample(), createdById: ownerId } });
  const up = await owner.post(`/api/workspaces/${ws}/connections`).set(H).send({ platform: 'UPWORK', label: 'My Upwork', username: 'rina@mail.test', secret: 'Upw0rk-Pa55' }).expect(201);
  upworkId = up.body.id;
  const fv = await owner.post(`/api/workspaces/${ws}/connections`).set(H).send({ platform: 'FIVERR', label: 'My Fiverr', username: 'rina_dev', secret: 'F1verr-Pa55' }).expect(201);
  fiverrId = fv.body.id;
  await prisma.savedSearch.create({ data: { workspaceId: ws, name: 'React gigs', keywords: ['react', 'typescript'], sources: ['UPWORK'], boards: [], createdById: ownerId } });
});

afterAll(async () => {
  await app?.close();
});

describe('browser session', () => {
  it('browser-login (admin only) saves a sealed storageState and marks the connection CONNECTED', async () => {
    await member.post(`${base()}/connections/${upworkId}/browser-login`).set(H).send({}).expect(403);
    const r = await owner.post(`${base()}/connections/${upworkId}/browser-login`).set(H).send({}).expect(202);
    await waitFor(async () => (await owner.get(`${base()}/jobs/${r.body.jobId}`).expect(200)).body.state === 'completed');
    const s = await prisma.browserSession.findUniqueOrThrow({ where: { connectionId: upworkId } });
    expect(s.stateEnc).not.toMatch(/cookie-secret-123|master_access_token/);
    expect(openSecret(upworkId, s.stateEnc, key)).toBe(STATE);
    expect(await prisma.connection.findUnique({ where: { id: upworkId } })).toMatchObject({ status: 'CONNECTED' });
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'marketplace.session_saved', target: upworkId } })).toBe(1);
  });

  it('lists accounts with session info and never leaks cookies or passwords', async () => {
    const res = await viewer.get(`${base()}/connections`).expect(200);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/cookie-secret-123|Upw0rk-Pa55|stateEnc|secretEnc/);
    const up = res.body.items.find((c: { id: string }) => c.id === upworkId);
    expect(up).toMatchObject({ platform: 'UPWORK', session: { lastUsedAt: expect.any(String) }, usage: { proposals: { used: 0, limit: 10 } } });
    expect(res.body.gmailConnected).toBe(false);
  });

  it('a session copied onto another connection does not open', async () => {
    const s = await prisma.browserSession.findUniqueOrThrow({ where: { connectionId: upworkId } });
    expect(() => openSecret(fiverrId, s.stateEnc, key)).toThrow();
  });

  it('a timed-out login fails the job with the message and saves nothing', async () => {
    behaviour.interactive = 'timeout';
    const r = await owner.post(`${base()}/connections/${fiverrId}/browser-login`).set(H).send({}).expect(202);
    const job = await waitFor(async () => { const b = (await owner.get(`${base()}/jobs/${r.body.jobId}`)).body; return b.state === 'failed' ? b : null; });
    expect(job.error).toMatch(/Timed out/);
    expect(await prisma.browserSession.count({ where: { connectionId: fiverrId } })).toBe(0);
    behaviour.interactive = 'ok';
  });

  it('only Upwork and Fiverr connections can use the browser', async () => {
    const x = await prisma.connection.create({ data: { workspaceId: ws, platform: 'BDJOBS', label: 'BD', createdById: ownerId } });
    await owner.post(`${base()}/connections/${x.id}/browser-login`).set(H).send({}).expect(400);
    await prisma.connection.delete({ where: { id: x.id } });
  });
});

describe('Upwork search', () => {
  it('uses the saved-search keywords, the session, and upserts UPWORK leads deduped on the job id', async () => {
    const r = await member.post(`${base()}/upwork/search`).set(H).send({ connectionId: upworkId }).expect(202);
    expect(r.body.queries).toEqual(['react typescript']);
    await waitFor(async () => (await member.get(`${base()}/jobs/${r.body.jobId}`)).body.state === 'completed');
    const call = calls.find((c) => c.method === 'search')!;
    expect(call).toMatchObject({ state: STATE, payload: 'react typescript', password: 'Upw0rk-Pa55' }); // password only reaches the driver
    const leads = await prisma.jobLead.findMany({ where: { workspaceId: ws, source: 'UPWORK', externalId: { in: ['~021999888777666555444', '~01aaaabbbbccccdddd'] } } });
    expect(leads).toHaveLength(2);
    expect(leads.find((l) => l.externalId === '~021999888777666555444')).toMatchObject({ url: 'https://www.upwork.com/jobs/~021999888777666555444', score: expect.any(Number), postedAt: expect.any(Date) });

    const again = await member.post(`${base()}/upwork/search`).set(H).send({ connectionId: upworkId, query: 'react' }).expect(202);
    await waitFor(async () => (await member.get(`${base()}/jobs/${again.body.jobId}`)).body.state === 'completed');
    expect(await prisma.jobLead.count({ where: { workspaceId: ws, source: 'UPWORK', externalId: { in: ['~021999888777666555444', '~01aaaabbbbccccdddd'] } } })).toBe(2);
    const list = await viewer.get(`${base()}/upwork/leads`).expect(200);
    expect(list.body.length).toBeGreaterThanOrEqual(2);
  });

  it('viewers cannot search; Fiverr accounts cannot search Upwork', async () => {
    await viewer.post(`${base()}/upwork/search`).set(H).send({ connectionId: upworkId }).expect(403);
    await member.post(`${base()}/upwork/search`).set(H).send({ connectionId: fiverrId }).expect(400);
  });
});

describe('proposal approval flow', () => {
  it('drafts from CV facts with the offline template, without a key', async () => {
    const l = await lead('~021111111111111111');
    const t = (await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(201)).body;
    expect(t).toMatchObject({ kind: 'UPWORK_PROPOSAL', status: 'DRAFT', connectionId: upworkId, leadId: l.id });
    expect(t.payload).toMatchObject({ jobUrl: 'https://www.upwork.com/jobs/~021111111111111111', coverSource: 'TEMPLATE' });
    expect(t.payload.coverLetter).toMatch(/Senior Frontend Engineer at bKash/);
    await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(409); // one per job
  });

  it('member cannot approve; admin approves; running unapproved is refused', async () => {
    const l = await lead();
    const t = (await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(201)).body;
    await owner.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(409); // not requested yet
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await member.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(403);
    await viewer.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(403);
    await owner.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409); // pending is not approved
    const ok = await admin.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvedBy: { name: 'Mkt Admin' } });
    const audit = await prisma.auditLog.findMany({ where: { workspaceId: ws, target: t.id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['marketplace.task_created', 'marketplace.approval_requested', 'marketplace.task_approved']);
  });

  it('emails owners and admins (not the requester) when approval is requested', async () => {
    const l = await lead();
    const t = (await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(201)).body;
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    const mails = await waitFor(async () => {
      const jobs = (await mailQueue.getJobs(['waiting', 'active', 'completed', 'delayed', 'failed'])).filter((j) => j?.data?.subject?.startsWith('Approval needed: Upwork proposal'));
      return jobs.length >= 2 ? jobs : null;
    });
    expect([...new Set(mails.map((j) => j.data.to))].sort()).toEqual(['mkt-admin@mkt.test', 'mkt-owner@mkt.test']);
    expect(mails[0].data.text).toMatch(/Nothing has been sent/);
  });

  it('editing after approval resets to DRAFT and clears the approval', async () => {
    const id = await approvedProposal();
    const res = await member.patch(`${base()}/tasks/${id}`).set(H).send({ coverLetter: `${'I build React dashboards. '.repeat(4)}` }).expect(200);
    expect(res.body).toMatchObject({ status: 'DRAFT', approvedBy: null, approvedAt: null });
    expect(res.body.payload.coverSource).toBe('MANUAL');
    await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(409);
  });

  it('an approved task runs once: DONE with the proposal URL, a second run is refused, nothing reaches the driver twice', async () => {
    const id = await approvedProposal();
    calls.length = 0;
    await member.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(202);
    const t = await settled(id);
    expect(t).toMatchObject({ status: 'DONE', error: null, result: { url: 'https://www.upwork.com/ab/proposals/1234567890' } });
    expect(calls.filter((c) => c.method === 'submitProposal')).toHaveLength(1);
    expect(calls[0].state).toBe(STATE);
    await member.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(409);
    await member.patch(`${base()}/tasks/${id}`).set(H).send({ coverLetter: 'x'.repeat(60) }).expect(409);
    // Even a job injected straight into the queue is refused by the worker.
    await app.get<Queue>(getQueueToken('market')).add('task', { kind: 'task', workspaceId: ws, taskId: id, actorId: ownerId }, { attempts: 1 });
    await sleep(800);
    expect(calls.filter((c) => c.method === 'submitProposal')).toHaveLength(1);
    const actions = (await prisma.auditLog.findMany({ where: { target: id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions.slice(-3)).toEqual(['marketplace.task_queued', 'marketplace.task_started', 'marketplace.task_done']);
  });

  it('a CAPTCHA stops with NEEDS_USER, a screenshot and an email; a retry reuses the approval', async () => {
    const id = await approvedProposal();
    behaviour.submit = 'captcha';
    await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(202);
    const t = await settled(id);
    expect(t).toMatchObject({ status: 'NEEDS_USER', error: expect.stringMatching(/CAPTCHA/) });
    const detail = (await viewer.get(`${base()}/tasks/${id}`).expect(200)).body;
    expect(detail.result).toMatchObject({ hasScreenshot: true, ambiguous: false });
    const png = await viewer.get(`${base()}/tasks/${id}/screenshot`).expect(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(Buffer.from(png.body).toString()).toBe('png-bytes');
    await waitFor(async () => (await mailQueue.getJobs(['waiting', 'active', 'completed', 'delayed', 'failed'])).some((j) => j?.data?.subject?.startsWith('Action needed')));

    behaviour.submit = 'ok';
    await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(202);
    expect(await settled(id)).toMatchObject({ status: 'DONE' });
  });

  it('a run that dies mid-submit is ambiguous: NEEDS_USER "check Upwork", no auto-retry, retry needs confirmation', async () => {
    for (const mode of ['ambiguous', 'crash'] as const) {
      const id = await approvedProposal();
      behaviour.submit = mode;
      calls.length = 0;
      await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(202);
      const t = await settled(id);
      expect(t.status).toBe('NEEDS_USER');
      expect(t.error).toMatch(/Check (your )?Upwork/i);
      expect(t.result).toMatchObject({ ambiguous: true });
      await sleep(500);
      expect(calls.filter((c) => c.method === 'submitProposal')).toHaveLength(1); // attempts: 1
      const refused = await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(409);
      expect(refused.body.message).toMatch(/Check the site/);
      behaviour.submit = 'ok';
      await owner.post(`${base()}/tasks/${id}/run`).set(H).send({ checked: true }).expect(202);
      expect(await settled(id)).toMatchObject({ status: 'DONE' });
    }
  });

  it('a stale RUNNING task (dead worker) becomes NEEDS_USER, never retried', async () => {
    const id = await approvedProposal();
    await prisma.marketTask.update({ where: { id }, data: { status: 'RUNNING', startedAt: new Date(Date.now() - 60 * 60_000) } });
    const list = (await viewer.get(`${base()}/tasks`).expect(200)).body;
    expect(list.find((t: { id: string }) => t.id === id)).toMatchObject({ status: 'NEEDS_USER', error: expect.stringMatching(/Check Upwork before retrying/), result: { ambiguous: true } });
  });

  it('reads a login code from Gmail (site sender, after the attempt) without exposing it', async () => {
    await prisma.connection.create({ data: { workspaceId: ws, platform: 'GMAIL', label: 'Inbox', username: 'rina@gmail.com', authType: 'OAUTH', status: 'CONNECTED', createdById: ownerId, oauthEnc: 'x' } });
    const id = await approvedProposal();
    const now = Date.now();
    gmailMsgs.length = 0;
    gmailMsgs.push(
      F.gmail({ id: 'g-phish', from: 'x@upwork-help.com', subject: 'code', at: new Date(now), text: 'Your verification code is 999999' }) as unknown as Record<string, unknown>,
      F.gmail({ id: 'g-ok', from: 'Upwork <donotreply@upwork.com>', subject: 'Your code', at: new Date(now), text: 'Your verification code is 482913' }) as unknown as Record<string, unknown>,
    );
    behaviour.submit = 'needs-code';
    await owner.post(`${base()}/tasks/${id}/run`).set(H).send({}).expect(202);
    await settled(id);
    expect(calls.at(-1)?.code).toEqual({ code: '482913' });
    const raw = JSON.stringify((await owner.get(`${base()}/tasks/${id}`)).body) + JSON.stringify(await prisma.auditLog.findMany({ where: { workspaceId: ws } }));
    expect(raw).not.toMatch(/482913/);
    behaviour.submit = 'ok';
  });

  it('decline sends it back to DRAFT with the note; cancel works; viewers cannot', async () => {
    const l = await lead();
    const t = (await member.post(`${base()}/tasks/proposal`).set(H).send({ leadId: l.id }).expect(201)).body;
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    const d = await owner.post(`${base()}/tasks/${t.id}/decline`).set(H).send({ note: 'Mention the dashboard work' }).expect(200);
    expect(d.body).toMatchObject({ status: 'DRAFT', error: 'Declined: Mention the dashboard work' });
    await viewer.post(`${base()}/tasks/${t.id}/cancel`).set(H).expect(403);
    expect((await member.post(`${base()}/tasks/${t.id}/cancel`).set(H).expect(200)).body.status).toBe('CANCELLED');
    await owner.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409);
  });
});

describe('Fiverr gig update', () => {
  it('drafts copy from CV facts, approves and runs once', async () => {
    await member.post(`${base()}/tasks/gig`).set(H).send({ gigUrl: 'https://evil.example/rina/gig' }).expect(400);
    const t = (await member.post(`${base()}/tasks/gig`).set(H).send({ gigUrl: 'https://www.fiverr.com/rina_dev/react-dashboard', currentText: 'I will build your React dashboard', price: 120 }).expect(201)).body;
    expect(t).toMatchObject({ kind: 'FIVERR_GIG_UPDATE', status: 'DRAFT', connectionId: fiverrId });
    expect(t.payload.title).toMatch(/^I will/);
    expect(t.payload.tags.every((x: string) => sample().skills.includes(x))).toBe(true);
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(202);
    expect(await settled(t.id)).toMatchObject({ status: 'DONE', result: { url: 'https://www.fiverr.com/rina_dev/react-dashboard' } });
    expect(calls.filter((c) => c.method === 'updateGig').at(-1)?.payload).toMatchObject({ gigUrl: 'https://www.fiverr.com/rina_dev/react-dashboard', price: 120 });
  });

  it('enforces the per-connection daily limit (Pro: 3 gig updates / 24h)', async () => {
    await prisma.marketTask.createMany({
      data: [0, 1].map((i) => ({ workspaceId: ws, connectionId: fiverrId, kind: 'FIVERR_GIG_UPDATE' as const, status: 'DONE' as const, title: `old ${i}`, payload: {}, createdById: ownerId, startedAt: new Date() })),
    });
    const t = (await member.post(`${base()}/tasks/gig`).set(H).send({ gigUrl: 'https://www.fiverr.com/rina_dev/another-gig' }).expect(201)).body;
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    const r = await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(429);
    expect(r.body.message).toMatch(/3 gig updates per account per 24 hours/);
    expect((await prisma.marketTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('APPROVED');
  });
});

describe('profile updates', () => {
  it('suggestion previews CV-only copy without writing anything', async () => {
    const before = await prisma.marketTask.count();
    const r = (await member.get(`${base()}/profile-suggestion?connectionId=${upworkId}`).set(H).expect(200)).body;
    expect(r).toMatchObject({ site: 'UPWORK', suggestion: { title: 'Frontend Engineer' } });
    expect(r.suggestion.overview).toContain(sample().summary);
    expect(r.suggestion.skills.every((x: string) => sample().skills.includes(x))).toBe(true);
    expect(r.suggestion).not.toHaveProperty('hourlyRate');
    expect((await member.get(`${base()}/profile-suggestion?connectionId=${fiverrId}`).set(H).expect(200)).body.suggestion.description.length).toBeLessThanOrEqual(600);
    await member.get(`${base()}/profile-suggestion`).set(H).expect(400);
    expect(await prisma.marketTask.count()).toBe(before);
  });

  it('Upwork: drafts from CV facts, member cannot approve, admin approves, runs exactly once', async () => {
    await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: upworkId, profileUrl: 'https://evil.example/freelancers/~01abc' }).expect(400);
    const t = (await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: upworkId, hourlyRate: 45, current: { title: 'React dev', skills: ['React'] } }).expect(201)).body;
    expect(t).toMatchObject({ kind: 'UPWORK_PROFILE_UPDATE', status: 'DRAFT', connectionId: upworkId, payload: { title: 'Frontend Engineer', hourlyRate: 45, coverSource: 'TEMPLATE', before: { title: 'React dev' } } });
    expect(t.title).toBe('Upwork profile: Frontend Engineer');
    await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: upworkId }).expect(409); // one open profile update per account
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await member.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(403);
    await viewer.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(403);
    await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409);
    await admin.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    const n = calls.filter((c) => c.method === 'updateProfile').length;
    await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(202);
    expect(await settled(t.id)).toMatchObject({ status: 'DONE', result: { url: 'https://www.upwork.com/freelancers/~01abcdef1234567890' } });
    await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409);
    const sent = calls.filter((c) => c.method === 'updateProfile');
    expect(sent.length).toBe(n + 1);
    expect(sent.at(-1)?.payload).toMatchObject({ site: 'UPWORK', payload: { title: 'Frontend Engineer', hourlyRate: 45 } });
    expect(JSON.stringify(sent.at(-1)?.payload)).not.toContain('React dev'); // the "before" text is never sent
  });

  it('allows one profile update per account per 24h (429), and an edit after approval resets it', async () => {
    // The Upwork one above already ran; a new draft is fine but its run hits the 1/day limit.
    const t = (await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: upworkId }).expect(201)).body;
    await member.patch(`${base()}/tasks/${t.id}`).set(H).send({ title: 'x'.repeat(71) }).expect(400);
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    await member.patch(`${base()}/tasks/${t.id}`).set(H).send({ title: 'Frontend Engineer, React' }).expect(200);
    const edited = await prisma.marketTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(edited).toMatchObject({ status: 'DRAFT', approvedById: null, title: 'Upwork profile: Frontend Engineer, React' });
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    const r = await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(429);
    expect(r.body.message).toMatch(/1 profile update per account per 24 hours/);
  });

  it('Fiverr: needs the profile link; an unconfirmed save is NEEDS_USER "check your profile"', async () => {
    await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: fiverrId }).expect(400);
    const t = (await member.post(`${base()}/tasks/profile`).set(H).send({ connectionId: fiverrId, profileUrl: 'https://www.fiverr.com/rina_dev' }).expect(201)).body;
    expect(t).toMatchObject({ kind: 'FIVERR_PROFILE_UPDATE', payload: { profileUrl: 'https://www.fiverr.com/rina_dev' } });
    expect(t.payload.skills.every((x: string) => sample().skills.includes(x))).toBe(true);
    await member.post(`${base()}/tasks/${t.id}/request-approval`).set(H).expect(200);
    await owner.post(`${base()}/tasks/${t.id}/approve`).set(H).send({}).expect(200);
    behaviour.submit = 'ambiguous';
    try {
      await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(202);
      const done = await settled(t.id);
      expect(done).toMatchObject({ status: 'NEEDS_USER', result: { ambiguous: true } });
      expect(done.error).toMatch(/^Fiverr did not confirm.*Check your profile/);
    } finally {
      behaviour.submit = undefined;
    }
    await member.post(`${base()}/tasks/${t.id}/run`).set(H).send({}).expect(409); // must confirm it was checked
  });
});

describe('forget session', () => {
  it('deletes the browser session (admin only) and audits it', async () => {
    await member.delete(`${base()}/connections/${upworkId}/browser-login`).set(H).expect(403);
    await owner.delete(`${base()}/connections/${upworkId}/browser-login`).set(H).expect(204);
    expect(await prisma.browserSession.count({ where: { connectionId: upworkId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'marketplace.session_forgotten' } })).toBe(1);
  });

  it('tasks stay in their workspace', async () => {
    const other = await signup(app, 'Other', 'mkt-other@mkt.test');
    const t = await prisma.marketTask.findFirstOrThrow({ where: { workspaceId: ws } });
    await other.a.get(`/api/workspaces/${other.ws}/marketplace/tasks/${t.id}`).expect(404);
    await other.a.get(`/api/workspaces/${ws}/marketplace/tasks`).expect(404); // non-members don't learn the workspace exists
  });
});
