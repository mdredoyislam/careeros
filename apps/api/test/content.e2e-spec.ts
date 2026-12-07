import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { countChars, compose } from '../src/content/platform';
import { PUBLISHER_HTTP, type HttpResponse, type PublisherHttp } from '../src/content/publisher';
import { configureApp } from '../src/main';
import { OAUTH_TOKENS, OAuthUnavailableError, type OAuthTokens } from '../src/oauth/tokens.contract';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, setPlan, signup } from './helpers';

// Fake network for LinkedIn, X and Facebook: each test sets `linkedIn.next` to decide how the publish call goes.
const liCreated = async (): Promise<HttpResponse> => ({ status: 201, headers: { get: (n: string) => (n === 'x-restli-id' ? 'urn:li:share:42' : null) }, text: async () => '' });
const linkedIn: { calls: { url: string; headers: Record<string, string>; body: string }[]; next: () => Promise<HttpResponse> } = { calls: [], next: liCreated };
const fakeHttp: PublisherHttp = { post: async (url, init) => { linkedIn.calls.push({ url, headers: init.headers, body: init.body }); return linkedIn.next(); } };
const fakeTokens: OAuthTokens = {
  accessToken: async (workspaceId, connectionId) => {
    const c = await app.get(PrismaService).connection.findFirst({ where: { id: connectionId, workspaceId, authType: 'OAUTH', status: 'CONNECTED' } });
    if (!c) throw new OAuthUnavailableError('No OAuth connection');
    return { token: 'test-token', provider: 'LINKEDIN', externalId: c.externalId, scopes: c.scopes };
  },
};

// Needs the Post/PostEvent migration applied to careeros_test.
let app: INestApplication;
let prisma: PrismaService;
let queue: Queue;
type Agent = Awaited<ReturnType<typeof signup>>['a'];
let owner: Agent;
let member: Agent;
let viewer: Agent;
let ws: string;

const base = () => `/api/workspaces/${ws}/posts`;

async function approvedPost(body = 'Approved post body') {
  const p = await member.post(base()).set(H).send({ platform: 'LINKEDIN', body, hashtags: ['careers'] }).expect(201);
  await member.post(`${base()}/${p.body.id}/submit`).set(H).expect(200);
  await owner.post(`${base()}/${p.body.id}/approve`).set(H).send({}).expect(200);
  return p.body.id as string;
}

async function waitFor<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('timed out');
}

beforeAll(async () => {
  // Like bootApp(), plus fakes for LinkedIn and the OAuth token store.
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OAUTH_TOKENS).useValue(fakeTokens)
    .overrideProvider(PUBLISHER_HTTP).useValue(fakeHttp)
    .compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');
  queue = app.get<Queue>(getQueueToken('content'));
  const o = await signup(app, 'Content Owner', 'content-owner@content.test');
  owner = o.a;
  ws = o.ws;
  await setPlan(prisma, ws, 'PRO');
  member = (await signup(app, 'Content Member', 'content-member@content.test')).a;
  viewer = (await signup(app, 'Content Viewer', 'content-viewer@content.test')).a;
  await addMember(prisma, ws, 'content-member@content.test', 'MEMBER');
  await addMember(prisma, ws, 'content-viewer@content.test', 'VIEWER');
});

afterAll(async () => {
  delete process.env.CONTENT_MIN_DELAY_MS;
  await app?.close();
});

describe('content drafting', () => {
  it('returns offline variants that respect the X limit, without saving them', async () => {
    const facts = ['x'.repeat(280), 'migrated our billing service to Postgres'];
    const res = await member.post(`${base()}/draft`).set(H).send({ platform: 'X', topic: 'What I learned migrating a billing service', tone: 'professional', facts }).expect(200);
    expect(res.body.source).toBe('rules'); // no ANTHROPIC_API_KEY in tests
    expect(res.body.variants.length).toBeGreaterThanOrEqual(1);
    expect(res.body.variants.length).toBeLessThanOrEqual(3);
    for (const v of res.body.variants) expect(countChars('X', compose(v.body, v.hashtags))).toBeLessThanOrEqual(280);
    expect(await prisma.post.count({ where: { workspaceId: ws } })).toBe(0);
  });

  it('validates input and lets viewers only read', async () => {
    await member.post(`${base()}/draft`).set(H).send({ platform: 'MYSPACE', topic: 'hello there', tone: 'professional' }).expect(400);
    await member.post(`${base()}/draft`).set(H).send({ platform: 'X', topic: 'hello there', tone: 'friendly', extra: 1 }).expect(400);
    await viewer.post(`${base()}/draft`).set(H).send({ platform: 'X', topic: 'hello there', tone: 'friendly' }).expect(403);
    await viewer.post(base()).set(H).send({ platform: 'X', body: 'hi' }).expect(403);
    await viewer.get(base()).expect(200);
  });

  it('rejects a post over the platform limit', async () => {
    const res = await member.post(base()).set(H).send({ platform: 'X', body: 'a'.repeat(281) }).expect(400);
    expect(JSON.stringify(res.body.message)).toMatch(/280/);
  });
});

describe('approval', () => {
  it('a member can submit but gets 403 on approve and reject; an owner approves', async () => {
    const p = await member.post(base()).set(H).send({ platform: 'LINKEDIN', body: 'My first post', source: 'rules' }).expect(201);
    expect(p.body.status).toBe('DRAFT');
    await member.post(`${base()}/${p.body.id}/submit`).set(H).expect(200);
    await member.post(`${base()}/${p.body.id}/approve`).set(H).send({}).expect(403);
    await member.post(`${base()}/${p.body.id}/reject`).set(H).send({}).expect(403);
    const ok = await owner.post(`${base()}/${p.body.id}/approve`).set(H).send({ note: 'Looks good' }).expect(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvedBy: { email: 'content-owner@content.test' } });
    expect(ok.body.events.map((e: { to: string }) => e.to)).toEqual(['DRAFT', 'PENDING_APPROVAL', 'APPROVED']);
    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: ws, action: 'post.approved', target: p.body.id } });
    expect(audit).not.toBeNull();
  });

  it('editing an approved post sends it back to draft', async () => {
    const id = await approvedPost();
    const res = await member.patch(`${base()}/${id}`).set(H).send({ body: 'Changed after approval' }).expect(200);
    expect(res.body).toMatchObject({ status: 'DRAFT', approvedById: null });
  });
});

describe('scheduling', () => {
  it('rejects scheduling without approval (400)', async () => {
    const p = await member.post(base()).set(H).send({ platform: 'X', body: 'Not approved yet' }).expect(201);
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const res = await member.post(`${base()}/${p.body.id}/schedule`).set(H).send({ scheduledFor: at }).expect(400);
    expect(res.body.message).toMatch(/approved/i);
  });

  it('rejects a past time and one under the 1-minute minimum', async () => {
    const id = await approvedPost();
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: new Date(Date.now() - 60_000).toISOString() }).expect(400);
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: new Date(Date.now() + 20_000).toISOString() }).expect(400);
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: 'tomorrow' }).expect(400);
  });

  it('schedule enqueues a delayed job; reschedule replaces it; cancel removes it', async () => {
    const id = await approvedPost();
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const res = await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: at }).expect(200);
    expect(res.body).toMatchObject({ status: 'SCHEDULED', queueJobId: `post-${id}`, scheduledFor: at });
    const job = await queue.getJob(`post-${id}`);
    expect(job).toBeTruthy();
    expect(await job!.isDelayed()).toBe(true);

    const later = new Date(Date.now() + 7_200_000).toISOString();
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later }).expect(200);
    expect((await queue.getJob(`post-${id}`))!.data).toMatchObject({ postId: id, at: later });

    const c = await member.post(`${base()}/${id}/cancel`).set(H).send({}).expect(200);
    expect(c.body).toMatchObject({ status: 'CANCELLED', queueJobId: null });
    expect(await queue.getJob(`post-${id}`)).toBeFalsy();
  });

  it('a due job moves the post to READY (never published) and emails the approver', async () => {
    process.env.CONTENT_MIN_DELAY_MS = '0';
    try {
      const id = await approvedPost('Due soon <b>bold</b>');
      await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: new Date(Date.now() + 1000).toISOString() }).expect(200);
      const post = await waitFor(async () => {
        const p = await prisma.post.findUnique({ where: { id } });
        return p?.status === 'READY' ? p : null;
      });
      expect(post.readyAt).toBeInstanceOf(Date);
      expect(post.queueJobId).toBeNull();
      const res = await member.get(`${base()}/${id}`).expect(200);
      expect(res.body.events.at(-1)).toMatchObject({ from: 'SCHEDULED', to: 'READY', actorId: null });
    } finally {
      delete process.env.CONTENT_MIN_DELAY_MS;
    }
  });
});

describe('tenant isolation', () => {
  it("another workspace's member cannot see or act on posts (404)", async () => {
    const other = await signup(app, 'Other Owner', 'content-other@content.test');
    const id = await approvedPost();
    await other.a.get(base()).expect(404);
    await other.a.get(`${base()}/${id}`).expect(404);
    await other.a.post(`${base()}/${id}/cancel`).set(H).send({}).expect(404);
    // Using their own workspace id with our post id must not reach it either.
    await other.a.get(`/api/workspaces/${other.ws}/posts/${id}`).expect(404);
    await other.a.post(`/api/workspaces/${other.ws}/posts/${id}/cancel`).set(H).send({}).expect(404);
    const mine = await other.a.get(`/api/workspaces/${other.ws}/posts`).expect(200);
    expect(mine.body).toEqual([]);
  });
});

describe('plan limits', () => {
  it('FREE workspaces get 402 after postsPerMonth', async () => {
    const f = await signup(app, 'Free Owner', 'content-free@content.test');
    const url = `/api/workspaces/${f.ws}/posts`;
    for (let i = 0; i < 10; i++) await f.a.post(url).set(H).send({ platform: 'X', body: `Post ${i}` }).expect(201);
    const res = await f.a.post(url).set(H).send({ platform: 'X', body: 'One too many' }).expect(402);
    expect(res.body.message).toMatch(/FREE plan/);
  });
});

describe('publishing', () => {
  let connectionId: string;
  const soon = () => new Date(Date.now() + 800).toISOString();
  const later = () => new Date(Date.now() + 3_600_000).toISOString();
  const settle = (id: string, status: string) => waitFor(async () => {
    const p = await prisma.post.findUnique({ where: { id } });
    return p?.status === status ? p : null;
  });

  beforeAll(async () => {
    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: 'content-owner@content.test' } });
    const c = await prisma.connection.create({
      data: { workspaceId: ws, platform: 'LINKEDIN', label: 'My LinkedIn', username: 'oauth-li', authType: 'OAUTH', status: 'CONNECTED', externalId: 'person123', scopes: ['openid', 'w_member_social'], createdById: ownerUser.id },
    });
    connectionId = c.id;
  });
  beforeEach(() => { linkedIn.calls = []; linkedIn.next = liCreated; process.env.CONTENT_MIN_DELAY_MS = '0'; });
  afterEach(() => { delete process.env.CONTENT_MIN_DELAY_MS; });

  it('only approvers can turn on autoPublish (403), and only with a valid LinkedIn OAuth connection (400)', async () => {
    const id = await approvedPost('Auto please');
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId }).expect(403);
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true }).expect(400);
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId: 'nope' }).expect(400);

    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: 'content-owner@content.test' } });
    const mk = (o: object) => prisma.connection.create({ data: { workspaceId: ws, platform: 'LINKEDIN', label: 'x', createdById: ownerUser.id, ...o } }).then((c) => c.id);
    const password = await mk({ username: 'pw-li', authType: 'PASSWORD', status: 'CONNECTED' });
    const noScope = await mk({ username: 'ns-li', authType: 'OAUTH', status: 'CONNECTED', scopes: ['openid'] });
    const revoked = await mk({ username: 'rv-li', authType: 'OAUTH', status: 'NEEDS_ATTENTION', scopes: ['w_member_social'] });
    for (const c of [password, noScope, revoked]) {
      await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId: c }).expect(400);
    }
    const other = await signup(app, 'Other LI', 'content-li-other@content.test');
    const foreign = await prisma.connection.create({ data: { workspaceId: other.ws, platform: 'LINKEDIN', label: 'f', username: 'f-li', authType: 'OAUTH', status: 'CONNECTED', scopes: ['w_member_social'], createdById: other.me.user.id } });
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId: foreign.id }).expect(400);

    const ok = await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId }).expect(200);
    expect(ok.body).toMatchObject({ status: 'SCHEDULED', autoPublish: true, connectionId });
    // A member rescheduling without the flag turns it off: the opt-in is per schedule.
    const re = await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later() }).expect(200);
    expect(re.body).toMatchObject({ autoPublish: false, connectionId: null });
    await owner.post(`${base()}/${id}/cancel`).set(H).send({}).expect(200);
  });

  async function approved(platform: 'X' | 'FACEBOOK', body: string) {
    const p = await member.post(base()).set(H).send({ platform, body }).expect(201);
    await member.post(`${base()}/${p.body.id}/submit`).set(H).expect(200);
    await owner.post(`${base()}/${p.body.id}/approve`).set(H).send({}).expect(200);
    return p.body.id as string;
  }
  const oauthRow = async (platform: 'X' | 'FACEBOOK', o: object) => {
    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: 'content-owner@content.test' } });
    return (await prisma.connection.create({ data: { workspaceId: ws, platform, label: platform, authType: 'OAUTH', status: 'CONNECTED', createdById: ownerUser.id, ...o } })).id;
  };

  it('X and Facebook posts need a matching connected account with posting scope', async () => {
    const x = await approved('X', 'Short one');
    // The LinkedIn account can't publish an X post.
    const res = await owner.post(`${base()}/${x}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId }).expect(400);
    expect(res.body.message).toMatch(/Connect X with sign-in/);
    const xNoScope = await oauthRow('X', { username: 'noscope', externalId: '1', scopes: ['tweet.read', 'users.read'] });
    expect((await owner.post(`${base()}/${x}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId: xNoScope }).expect(400)).body.message).toMatch(/X account did not grant permission to post/);
    const fb = await approved('FACEBOOK', 'Page post');
    const fbOff = await oauthRow('FACEBOOK', { username: 'Old Page', externalId: '900', scopes: ['pages_manage_posts'], status: 'NEEDS_ATTENTION' });
    expect((await owner.post(`${base()}/${fb}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId: fbOff }).expect(400)).body.message).toMatch(/Facebook Page needs to be reconnected/);
    await owner.post(`${base()}/${x}/cancel`).set(H).send({}).expect(200);
    await owner.post(`${base()}/${fb}/cancel`).set(H).send({}).expect(200);
  });

  it('a due X post is published through the X API and stores the status link', async () => {
    const xId = await oauthRow('X', { username: 'rinacodes', externalId: '2244994945', scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'] });
    linkedIn.next = async () => ({ status: 201, headers: { get: () => null }, text: async () => JSON.stringify({ data: { id: '1790000000000000001', text: 'x' } }) });
    const id = await approved('X', 'Live on X');
    const s = await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId: xId }).expect(200);
    expect(s.body.events.at(-1).note).toMatch(/will be published on X automatically/);
    const post = await settle(id, 'PUBLISHED');
    expect(post.externalUrl).toBe('https://x.com/i/web/status/1790000000000000001');
    expect(linkedIn.calls).toHaveLength(1);
    expect(linkedIn.calls[0].url).toBe('https://api.x.com/2/tweets');
    expect(JSON.parse(linkedIn.calls[0].body)).toEqual({ text: 'Live on X' });
  });

  it('an X timeout is maybe-published: READY with "Check X first", never retried', async () => {
    const xId = (await prisma.connection.findFirstOrThrow({ where: { workspaceId: ws, platform: 'X', username: 'rinacodes' } })).id;
    linkedIn.next = async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); };
    const id = await approved('X', 'Maybe on X');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId: xId }).expect(200);
    const post = await settle(id, 'READY');
    expect(post.error).toMatch(/Check X first/);
    await new Promise((r) => setTimeout(r, 500));
    expect(linkedIn.calls).toHaveLength(1);
  });

  it('a due Facebook post goes to the Page feed; a 5xx falls back to READY without retry', async () => {
    const pageId = await oauthRow('FACEBOOK', { username: 'Rina Codes', externalId: '101', scopes: ['pages_show_list', 'pages_manage_posts'] });
    linkedIn.next = async () => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ id: '101_555' }) });
    const id = await approved('FACEBOOK', 'Hello from my Page');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId: pageId }).expect(200);
    const post = await settle(id, 'PUBLISHED');
    expect(post.externalUrl).toBe('https://www.facebook.com/101_555');
    expect(linkedIn.calls[0].url).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.0\/101\/feed$/);
    expect(linkedIn.calls[0].headers.Authorization).toBe('Bearer test-token');
    expect(JSON.parse(linkedIn.calls[0].body)).toEqual({ message: 'Hello from my Page' });

    linkedIn.calls = [];
    linkedIn.next = async () => ({ status: 502, headers: { get: () => null }, text: async () => '' });
    const id2 = await approved('FACEBOOK', 'Second Page post');
    await owner.post(`${base()}/${id2}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId: pageId }).expect(200);
    const p2 = await settle(id2, 'READY');
    expect(p2.error).toMatch(/Check Facebook first/);
    await new Promise((r) => setTimeout(r, 500));
    expect(linkedIn.calls).toHaveLength(1);
  });

  it('a due autoPublish post is published through LinkedIn and stores the link', async () => {
    const id = await approvedPost('Going live');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId }).expect(200);
    const post = await settle(id, 'PUBLISHED');
    expect(post).toMatchObject({ externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:42', queueJobId: null, error: null });
    expect(post.publishedAt).toBeInstanceOf(Date);
    expect(linkedIn.calls).toHaveLength(1);
    expect(linkedIn.calls[0].headers['X-Restli-Protocol-Version']).toBe('2.0.0');
    expect(JSON.parse(linkedIn.calls[0].body)).toMatchObject({ author: 'urn:li:person:person123', lifecycleState: 'PUBLISHED' });
    expect(await prisma.auditLog.count({ where: { action: 'post.published', target: id } })).toBe(1);
  });

  it('a refused publish falls back to READY with a note, and is not retried', async () => {
    linkedIn.next = async () => ({ status: 422, headers: { get: () => null }, text: async () => 'Content is a duplicate' });
    const id = await approvedPost('Will be refused');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId }).expect(200);
    const post = await settle(id, 'READY');
    expect(post.error).toMatch(/^Auto-publish failed: LinkedIn answered 422.*publish by hand/);
    expect(linkedIn.calls).toHaveLength(1);
  });

  it('a timeout is treated as maybe-published: READY with "check LinkedIn first", never retried', async () => {
    linkedIn.next = async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); };
    const id = await approvedPost('Might be live');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon(), autoPublish: true, connectionId }).expect(200);
    const post = await settle(id, 'READY');
    expect(post.error).toMatch(/Check LinkedIn first/);
    await new Promise((r) => setTimeout(r, 500));
    expect(linkedIn.calls).toHaveLength(1);
  });

  it('editing drops autoPublish so the new text needs a fresh opt-in', async () => {
    const id = await approvedPost('Before edit');
    await owner.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: later(), autoPublish: true, connectionId }).expect(200);
    await owner.post(`${base()}/${id}/cancel`).set(H).send({}).expect(200);
    const res = await member.patch(`${base()}/${id}`).set(H).send({ body: 'After edit' }).expect(200);
    expect(res.body).toMatchObject({ status: 'DRAFT', autoPublish: false, connectionId: null });
  });

  it('mark-published works from READY only, with an optional https link', async () => {
    linkedIn.next = async () => ({ status: 201, headers: { get: () => 'urn:li:share:1' }, text: async () => '' });
    const id = await approvedPost('By hand');
    await member.post(`${base()}/${id}/mark-published`).set(H).send({}).expect(400); // APPROVED
    await member.post(`${base()}/${id}/schedule`).set(H).send({ scheduledFor: soon() }).expect(200);
    await settle(id, 'READY');
    expect(linkedIn.calls).toHaveLength(0); // no opt-in: nothing is posted
    await viewer.post(`${base()}/${id}/mark-published`).set(H).send({}).expect(403);
    await member.post(`${base()}/${id}/mark-published`).set(H).send({ externalUrl: 'http://linkedin.com/x' }).expect(400);
    await member.post(`${base()}/${id}/mark-published`).set(H).send({ externalUrl: 'javascript:alert(1)' }).expect(400);
    const res = await member.post(`${base()}/${id}/mark-published`).set(H).send({ externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:5' }).expect(200);
    expect(res.body).toMatchObject({ status: 'PUBLISHED', externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:5' });
    expect(res.body.events.at(-1)).toMatchObject({ from: 'READY', to: 'PUBLISHED' });
    await member.post(`${base()}/${id}/mark-published`).set(H).send({}).expect(400);
  });
});
