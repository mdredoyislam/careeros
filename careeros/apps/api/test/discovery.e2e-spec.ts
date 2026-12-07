import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DiscoveryModule } from '../src/discovery/discovery.module';
import { DiscoveryService } from '../src/discovery/discovery.service';
import { arbeitnow, ashby, greenhouse, himalayas, jobicy, remoteok, remotive, workable } from '../src/discovery/fixtures';
import { DiscoveryHttp, HttpStatusError } from '../src/discovery/http';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { addMember, H, PW, setPlan } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
type Agent = ReturnType<typeof request.agent>;
let owner: Agent, viewer: Agent, outsider: Agent;
let ws: string, otherWs: string, ownerId: string, cvId: string;

/** Network stand-in. `routes` is mutable so a test can break or change a source. Unknown URLs 404. */
const routes: Record<string, unknown> = {};
const httpCalls: string[] = [];
const fakeHttp = {
  async getJson(url: string) {
    httpCalls.push(url);
    const r = routes[url];
    if (r === undefined) throw new HttpStatusError(404);
    if (r instanceof Error) throw r;
    return structuredClone(r);
  },
  async getText(url: string) {
    httpCalls.push(url);
    throw new Error(`unexpected text fetch ${url}`); // RSS in these tests must be refused before fetching
  },
};

const REMOTIVE_URL = 'https://remotive.com/api/remote-jobs?search=react&limit=50';
const ARBEITNOW_URL = 'https://www.arbeitnow.com/api/job-board-api';
const GH_URL = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true';

const CV = {
  basics: { name: 'Disc Owner', headline: 'Frontend developer' }, summary: 'React and TypeScript apps.',
  skills: ['React', 'TypeScript', 'GraphQL'], experience: [{ company: 'Pathao', title: 'Engineer', bullets: ['Shipped a React design system.'] }],
};

async function signup(name: string, email: string) {
  const a = request.agent(app.getHttpServer());
  const res = await a.post('/api/auth/register').set(H).send({ name, email, password: PW }).expect(201);
  return { a, me: res.body, ws: res.body.workspaces[0].id as string };
}

const base = (w = ws) => `/api/workspaces/${w}`;
const valid = (over: Record<string, unknown> = {}) => ({ name: 'React roles', keywords: ['react'], sources: ['REMOTIVE'], ...over });

async function newSearch(over: Record<string, unknown> = {}) {
  return (await owner.post(`${base()}/saved-searches`).set(H).send(valid(over)).expect(201)).body as { id: string };
}

beforeAll(async () => {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  process.env.DISCOVERY_MIN_INTERVAL_MS = '0';
  // DiscoveryModule is imported explicitly in case app.module.ts doesn't register it yet (Nest dedupes if it does).
  const mod = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).overrideProvider(DiscoveryHttp).useValue(fakeHttp).compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');

  const o = await signup('Disc Owner', 'disc-owner@disc.test');
  owner = o.a; ws = o.ws; ownerId = o.me.user.id;
  viewer = (await signup('Disc Viewer', 'disc-viewer@disc.test')).a;
  const x = await signup('Disc Outsider', 'disc-outsider@disc.test');
  outsider = x.a; otherWs = x.ws;
  await addMember(prisma, ws, 'disc-viewer@disc.test', 'VIEWER');
  await setPlan(prisma, ws, 'PRO');
  const cv = await prisma.cv.create({ data: { workspaceId: ws, title: 'Main CV', createdById: ownerId } });
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: { skills: ['Cobol'] }, createdById: ownerId } });
  await prisma.cvVersion.create({ data: { cvId: cv.id, number: 2, content: CV, createdById: ownerId } }); // latest wins
  cvId = cv.id;
});

beforeEach(async () => {
  for (const k of Object.keys(routes)) delete routes[k];
  Object.assign(routes, { [REMOTIVE_URL]: remotive, [ARBEITNOW_URL]: arbeitnow, [GH_URL]: greenhouse });
  httpCalls.length = 0;
  await prisma.jobLead.deleteMany({ where: { workspaceId: ws } });
  await prisma.savedSearch.deleteMany({ where: { workspaceId: ws } });
  await prisma.jobPosting.deleteMany({ where: { workspaceId: ws } });
});

afterAll(async () => {
  await app?.close();
});

describe('saved searches: CRUD and validation', () => {
  it('creates, lists, reads, updates and deletes', async () => {
    const created = await owner.post(`${base()}/saved-searches`).set(H)
      .send(valid({ boards: ['greenhouse:acme', 'lever:beta', 'rss:https://feed.test/rss'], cvId, minScore: 70, schedule: 'DAILY', autoDraft: true, maxDrafts: 5, keywords: [' react ', 'node'] }))
      .expect(201);
    expect(created.body).toMatchObject({ name: 'React roles', keywords: ['react', 'node'], cvId, minScore: 70, schedule: 'DAILY', autoDraft: true, maxDrafts: 5, lastRunAt: null });
    const id = created.body.id;
    expect((await owner.get(`${base()}/saved-searches`).expect(200)).body.map((s: { id: string }) => s.id)).toEqual([id]);
    await owner.get(`${base()}/saved-searches/${id}`).expect(200);
    const upd = await owner.patch(`${base()}/saved-searches/${id}`).set(H).send({ remoteOnly: true, location: 'Berlin', cvId: null }).expect(200);
    expect(upd.body).toMatchObject({ remoteOnly: true, location: 'Berlin', cvId: null });
    await owner.delete(`${base()}/saved-searches/${id}`).set(H).expect(204);
    await owner.get(`${base()}/saved-searches/${id}`).expect(404);
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: ws, action: { startsWith: 'search.' } } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['search.created', 'search.updated', 'search.deleted']));
  });

  it.each([
    ['no keywords', { keywords: [] }],
    ['11 keywords', { keywords: Array.from({ length: 11 }, (_, i) => `k${i}`) }],
    ['a 61-char keyword', { keywords: ['x'.repeat(61)] }],
    ['an unknown source', { sources: ['INDEED'] }],
    ['no sources', { sources: [] }],
    ['a bad board prefix', { boards: ['workday:acme'] }],
    ['a path-y board token', { boards: ['greenhouse:../../x'] }],
    ['a host in a workable token', { boards: ['workable:evil.test/x'] }],
    ['a slash in an ashby token', { boards: ['ashby:a/b'] }],
    ['UPWORK as a search source', { sources: ['UPWORK'] }],
    ['an ftp feed', { boards: ['rss:ftp://x.test/feed'] }],
    ['21 boards', { boards: Array.from({ length: 21 }, (_, i) => `lever:c${i}`) }],
    ['minScore 101', { minScore: 101 }],
    ['maxDrafts 0', { maxDrafts: 0 }],
    ['maxDrafts 11', { maxDrafts: 11 }],
    ['a bad schedule', { schedule: 'HOURLY' }],
    ['an unknown field', { workspaceId: 'x' }],
  ])('rejects %s', async (_, over) => {
    await owner.post(`${base()}/saved-searches`).set(H).send(valid(over)).expect(400);
  });

  it('refuses a CV from another workspace', async () => {
    const outsiderId = (await prisma.user.findUniqueOrThrow({ where: { email: 'disc-outsider@disc.test' } })).id;
    const foreign = await prisma.cv.create({ data: { workspaceId: otherWs, title: 'Theirs', createdById: outsiderId } });
    await owner.post(`${base()}/saved-searches`).set(H).send(valid({ cvId: foreign.id })).expect(404);
    const s = await newSearch();
    await owner.patch(`${base()}/saved-searches/${s.id}`).set(H).send({ cvId: foreign.id }).expect(404);
  });

  it('FREE plan allows one saved search (402 on the second)', async () => {
    await setPlan(prisma, ws, 'FREE');
    try {
      await newSearch();
      const res = await owner.post(`${base()}/saved-searches`).set(H).send(valid()).expect(402);
      expect(res.body.message).toMatch(/Upgrade/);
    } finally {
      await setPlan(prisma, ws, 'PRO');
    }
  });
});

describe('saved searches: access', () => {
  it('viewers can read but not write, run, triage or import', async () => {
    const s = await newSearch();
    await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200);
    const lead = (await viewer.get(`${base()}/leads`).expect(200)).body.items[0];
    await viewer.get(`${base()}/saved-searches`).expect(200);
    await viewer.get(`${base()}/saved-searches/${s.id}`).expect(200);
    await viewer.post(`${base()}/saved-searches`).set(H).send(valid()).expect(403);
    await viewer.patch(`${base()}/saved-searches/${s.id}`).set(H).send({ name: 'x' }).expect(403);
    await viewer.delete(`${base()}/saved-searches/${s.id}`).set(H).expect(403);
    await viewer.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(403);
    await viewer.patch(`${base()}/leads/${lead.id}`).set(H).send({ status: 'SAVED' }).expect(403);
    await viewer.post(`${base()}/leads/${lead.id}/import`).set(H).expect(403);
  });

  it('other workspaces get 404 for searches and leads', async () => {
    const s = await newSearch();
    await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200);
    const lead = (await owner.get(`${base()}/leads`).expect(200)).body.items[0];
    await outsider.get(`${base()}/saved-searches`).expect(404);
    await outsider.get(`${base()}/leads`).expect(404);
    // Through their own workspace, our ids don't exist.
    await outsider.get(`${base(otherWs)}/saved-searches/${s.id}`).expect(404);
    await outsider.patch(`${base(otherWs)}/saved-searches/${s.id}`).set(H).send({ name: 'x' }).expect(404);
    await outsider.delete(`${base(otherWs)}/saved-searches/${s.id}`).set(H).expect(404);
    await outsider.post(`${base(otherWs)}/saved-searches/${s.id}/run`).set(H).expect(404);
    await outsider.patch(`${base(otherWs)}/leads/${lead.id}`).set(H).send({ status: 'DISMISSED' }).expect(404);
    await outsider.post(`${base(otherWs)}/leads/${lead.id}/import`).set(H).expect(404);
    expect((await outsider.get(`${base(otherWs)}/leads`).expect(200)).body.items).toEqual([]);
  });
});

describe('running a search', () => {
  it('dedupes on re-run and never resurrects a dismissed lead', async () => {
    const s = await newSearch({ sources: ['REMOTIVE', 'ARBEITNOW', 'GREENHOUSE'], boards: ['greenhouse:acme'] });
    const first = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    // Remotive: 1 react job (one untitled, one Go); Arbeitnow: 1; Greenhouse: 1.
    expect(first).toMatchObject({ found: 3, created: 3, updated: 0, errors: [] });
    expect(first.leads).toHaveLength(3);
    expect(first.leads.every((l: { score: unknown }) => l.score === null)).toBe(true); // no CV
    expect((await owner.get(`${base()}/saved-searches/${s.id}`)).body.lastRunAt).not.toBeNull();

    const feed = (await owner.get(`${base()}/leads`).expect(200)).body.items as { id: string; source: string; title: string; snippet: string }[];
    expect(feed.map((l) => l.source).sort()).toEqual(['ARBEITNOW', 'GREENHOUSE', 'REMOTIVE']);
    expect(feed.find((l) => l.source === 'REMOTIVE')!.snippet).toBe('We use React & TypeScript.'); // HTML stripped, script gone
    const gone = feed.find((l) => l.source === 'ARBEITNOW')!;
    await owner.patch(`${base()}/leads/${gone.id}`).set(H).send({ status: 'DISMISSED' }).expect(200);

    // The source edits its text; re-run updates snippet but leaves status alone.
    routes[ARBEITNOW_URL] = { data: [{ ...arbeitnow.data[0], description: 'React, GraphQL and Next.js' }] };
    const second = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    expect(second).toMatchObject({ found: 3, created: 0, updated: 3 });
    expect(second.leads.map((l: { id: string }) => l.id)).not.toContain(gone.id);
    const row = await prisma.jobLead.findUniqueOrThrow({ where: { id: gone.id } });
    expect(row).toMatchObject({ status: 'DISMISSED', snippet: 'React, GraphQL and Next.js' });
    expect(await prisma.jobLead.count({ where: { workspaceId: ws } })).toBe(3);
    expect((await owner.get(`${base()}/leads`)).body.items.map((l: { id: string }) => l.id)).not.toContain(gone.id);
    expect((await owner.get(`${base()}/leads?status=DISMISSED`)).body.items.map((l: { id: string }) => l.id)).toEqual([gone.id]);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'search.run' } })).toBeGreaterThanOrEqual(2);
  });

  it('runs the Ashby, Workable, Jobicy, Himalayas and Remote OK adapters', async () => {
    Object.assign(routes, {
      'https://api.ashbyhq.com/posting-api/job-board/acme': ashby,
      'https://apply.workable.com/api/v1/widget/accounts/zego?details=true': workable,
      'https://jobicy.com/api/jobs?count=50&tag=react': jobicy,
      'https://himalayas.app/jobs/api/search?q=react&sort=recent': himalayas,
      'https://remoteok.com/api': remoteok,
    });
    const s = await newSearch({ sources: ['ASHBY', 'WORKABLE', 'JOBICY', 'HIMALAYAS', 'REMOTEOK'], boards: ['ashby:acme', 'workable:zego'] });
    const r = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    // Ashby 1 (unlisted + non-react dropped), Workable 1, Jobicy 2, Himalayas 2, Remote OK 2 (legal notice + PPC dropped).
    expect(r).toMatchObject({ found: 8, created: 8, errors: [] });
    const feed = (await owner.get(`${base()}/leads`).expect(200)).body.items as { source: string; url: string | null }[];
    const by = (src: string) => feed.filter((l) => l.source === src);
    expect([by('ASHBY'), by('WORKABLE'), by('JOBICY'), by('HIMALAYAS'), by('REMOTEOK')].map((x) => x.length)).toEqual([1, 1, 2, 2, 2]);
    expect(by('REMOTEOK').every((l) => l.url?.startsWith('https://remoteok.com/remote-jobs/'))).toBe(true);
    expect(by('HIMALAYAS').every((l) => l.url?.startsWith('https://himalayas.app/companies/'))).toBe(true);
  });

  it('a failing source still returns the others', async () => {
    routes[ARBEITNOW_URL] = new HttpStatusError(503);
    const s = await newSearch({ sources: ['REMOTIVE', 'ARBEITNOW', 'GMAIL_ALERTS'] });
    const r = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    expect(r).toMatchObject({ found: 1, created: 1 });
    expect(r.errors).toEqual(expect.arrayContaining([
      { source: 'ARBEITNOW', message: expect.stringContaining('503') },
      { source: 'GMAIL_ALERTS', message: expect.any(String) },
    ]));
  });

  it('refuses a private-IP RSS feed and reports it as an error', async () => {
    const s = await newSearch({ sources: ['RSS', 'REMOTIVE'], boards: ['rss:http://127.0.0.1/feed'] });
    const r = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    expect(r.errors).toEqual([{ source: 'RSS', message: 'rss:http://127.0.0.1/feed: That address is not reachable from CareerOS' }]);
    expect(r.found).toBe(1);
    expect(httpCalls.some((u) => u.includes('127.0.0.1'))).toBe(false);
  });

  it('applies remoteOnly and location filters', async () => {
    const s = await newSearch({ sources: ['REMOTIVE', 'ARBEITNOW', 'GREENHOUSE'], boards: ['greenhouse:acme'], remoteOnly: true });
    const r = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    expect(r.found).toBe(2); // Berlin onsite role dropped
    const s2 = await newSearch({ name: 'Berlin', sources: ['ARBEITNOW', 'GREENHOUSE'], boards: ['greenhouse:acme'], location: 'berlin' });
    expect((await owner.post(`${base()}/saved-searches/${s2.id}/run`).set(H).expect(200)).body.found).toBe(1);
  });

  it('scores leads with the latest version of the search CV', async () => {
    const s = await newSearch({ cvId });
    const r = (await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200)).body;
    expect(r.leads).toHaveLength(1);
    expect(r.leads[0].score).toBe(100); // v2 (React/TypeScript) covers it; v1 (Cobol) would score 0
    expect((await prisma.jobLead.findUniqueOrThrow({ where: { id: r.leads[0].id } })).score).toBe(100);
    expect((await owner.get(`${base()}/leads?minScore=100`)).body.items).toHaveLength(1);
    await prisma.jobLead.update({ where: { id: r.leads[0].id }, data: { score: 50 } });
    expect((await owner.get(`${base()}/leads?minScore=60`)).body.items).toEqual([]);
    const src = r.leads[0] && (await prisma.jobLead.findUniqueOrThrow({ where: { id: r.leads[0].id } })).source;
    expect((await owner.get(`${base()}/leads?source=${src}`)).body.items.every((l: { source: string }) => l.source === src)).toBe(true);
    expect((await owner.get(`${base()}/leads?source=${src === 'BDJOBS' ? 'RSS' : 'BDJOBS'}`)).body.items.some((l: { id: string }) => l.id === r.leads[0].id)).toBe(false);
  });

  it('throttles "run now" per search', async () => {
    const s = await newSearch();
    process.env.DISCOVERY_MIN_INTERVAL_MS = '60000';
    try {
      await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200);
      await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(429);
      // The agent's direct call is not throttled.
      await expect(app.get(DiscoveryService).runSearch(ws, s.id)).resolves.toMatchObject({ found: 1 });
    } finally {
      process.env.DISCOVERY_MIN_INTERVAL_MS = '0';
    }
  });
});

describe('leads', () => {
  it('paginates 30 per page by score then recency', async () => {
    const s = await newSearch();
    await prisma.jobLead.createMany({
      data: Array.from({ length: 35 }, (_, i) => ({
        workspaceId: ws, searchId: s.id, source: 'RSS' as const, externalId: `p${i}`, title: `Role ${i}`, company: 'Co', snippet: 'x',
        score: i === 34 ? null : i, foundAt: new Date(Date.now() - i * 1000),
      })),
    });
    const p1 = (await owner.get(`${base()}/leads?searchId=${s.id}`).expect(200)).body;
    expect(p1.items).toHaveLength(30);
    expect(p1.items[0].score).toBe(33);
    expect(p1.nextCursor).toBe(p1.items[29].id);
    const p2 = (await owner.get(`${base()}/leads?searchId=${s.id}&cursor=${p1.nextCursor}`).expect(200)).body;
    expect(p2.items.map((l: { score: number | null }) => l.score)).toEqual([3, 2, 1, 0, null]);
    expect(p2.nextCursor).toBeNull();
    await owner.get(`${base()}/leads?cursor=nope`).expect(400);
  });

  it('saves and validates status changes', async () => {
    const s = await newSearch();
    await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200);
    const lead = (await owner.get(`${base()}/leads`)).body.items[0];
    expect((await owner.patch(`${base()}/leads/${lead.id}`).set(H).send({ status: 'SAVED' }).expect(200)).body.status).toBe('SAVED');
    await owner.patch(`${base()}/leads/${lead.id}`).set(H).send({ status: 'IMPORTED' }).expect(400);
    expect((await owner.get(`${base()}/leads?status=SAVED`)).body.items).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'lead.saved' } })).toBeGreaterThanOrEqual(1);
  });

  it('imports a lead as a DISCOVERY job once (409 on the second)', async () => {
    const s = await newSearch();
    await owner.post(`${base()}/saved-searches/${s.id}/run`).set(H).expect(200);
    const lead = (await owner.get(`${base()}/leads`)).body.items[0];
    const job = (await owner.post(`${base()}/leads/${lead.id}/import`).set(H).expect(201)).body;
    expect(job).toMatchObject({ source: 'DISCOVERY', title: 'Senior React Engineer', company: 'Acme Remote', workspaceId: ws, description: 'We use React & TypeScript.', remote: true });
    expect(await prisma.jobLead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ status: 'IMPORTED', jobId: job.id });
    await owner.get(`${base()}/jobs/${job.id}`).expect(200);
    await owner.post(`${base()}/leads/${lead.id}/import`).set(H).expect(409);
    await owner.patch(`${base()}/leads/${lead.id}`).set(H).send({ status: 'DISMISSED' }).expect(409);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'lead.imported' } })).toBe(1);
  });
});
