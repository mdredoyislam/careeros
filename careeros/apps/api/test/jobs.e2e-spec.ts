import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service';
import { addMember, bootApp, H, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
type Agent = Awaited<ReturnType<typeof signup>>['a'];

let owner: Agent, member: Agent, viewer: Agent, outsider: Agent;
let ws: string, otherWs: string, ownerId: string;
let cvVersionId: string;

const DESCRIPTION = 'We need a Frontend Engineer with React, TypeScript and GraphQL. Kubernetes and Terraform are a plus. Remote friendly.';
const CV = {
  basics: { name: 'Jobs Owner', headline: 'Frontend developer', email: 'jobs-owner@jobs.test', links: [] },
  summary: 'I build accessible web apps.',
  skills: ['React', 'TypeScript', 'GraphQL'],
  experience: [{ company: 'Pathao', title: 'Software Engineer', start: '2022-01', end: '', location: 'Dhaka', bullets: ['Shipped a React design system used by 6 teams.'] }],
  education: [], projects: [], certifications: [],
};

async function seedCv(workspaceId: string, userId: string) {
  const cv = await prisma.cv.create({ data: { workspaceId, title: 'Main CV', createdById: userId } });
  const v = await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: CV, createdById: userId } });
  return v.id as string;
}

const base = (w = ws) => `/api/workspaces/${w}`;

async function newJob(a: Agent = owner, extra: Record<string, unknown> = {}) {
  const res = await a.post(`${base()}/jobs`).set(H).send({ title: 'Frontend Engineer', company: 'Acme Robotics', description: DESCRIPTION, ...extra }).expect(201);
  return res.body as { id: string; keywords: string[] };
}

async function newApplication(a: Agent = owner, jobId?: string) {
  const job = jobId ?? (await newJob()).id;
  const res = await a.post(`${base()}/applications`).set(H).send({ jobId: job, cvVersionId }).expect(201);
  return res.body as { id: string; status: string; matchScore: number };
}

beforeAll(async () => {
  ({ app, prisma } = await bootApp());
  const o = await signup(app, 'Jobs Owner', 'jobs-owner@jobs.test');
  owner = o.a; ws = o.ws; ownerId = o.me.user.id;
  member = (await signup(app, 'Jobs Member', 'jobs-member@jobs.test')).a;
  viewer = (await signup(app, 'Jobs Viewer', 'jobs-viewer@jobs.test')).a;
  const x = await signup(app, 'Jobs Outsider', 'jobs-outsider@jobs.test');
  outsider = x.a; otherWs = x.ws;
  await addMember(prisma, ws, 'jobs-member@jobs.test', 'MEMBER');
  await addMember(prisma, ws, 'jobs-viewer@jobs.test', 'VIEWER');
  await setPlan(prisma, ws, 'PRO');
  cvVersionId = await seedCv(ws, ownerId);
});

afterAll(async () => {
  await app?.close();
});

describe('jobs: import', () => {
  it('creates a job from pasted text with deterministic keywords', async () => {
    const job = await newJob(member);
    expect(job).toMatchObject({ title: 'Frontend Engineer', company: 'Acme Robotics', source: 'MANUAL', workspaceId: ws });
    expect(job.keywords).toEqual(expect.arrayContaining(['react', 'typescript', 'graphql', 'kubernetes']));
    const list = await owner.get(`${base()}/jobs`).expect(200);
    expect(list.body.map((j: { id: string }) => j.id)).toContain(job.id);
  });

  it('validates pasted jobs', async () => {
    await owner.post(`${base()}/jobs`).set(H).send({ title: 'X', company: 'Y', description: 'short' }).expect(400);
    await owner.post(`${base()}/jobs`).set(H).send({ title: 'Role', company: 'Co', description: DESCRIPTION, createdById: 'x' }).expect(400);
  });

  it.each([
    'http://localhost:3001/api/health', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/',
    'file:///etc/passwd', 'http://10.0.0.1/', 'http://100.64.0.1/',
  ])('refuses to fetch %s', async (url) => {
    await owner.post(`${base()}/jobs/import`).set(H).send({ url }).expect(400);
  });

  it('viewers cannot create jobs', async () => {
    await viewer.post(`${base()}/jobs`).set(H).send({ title: 'Role', company: 'Co', description: DESCRIPTION }).expect(403);
    await viewer.get(`${base()}/jobs`).expect(200);
  });
});

describe('jobs: tenant isolation', () => {
  it('hides another workspace entirely', async () => {
    const job = await newJob();
    const appRow = await newApplication(owner, job.id);
    await outsider.get(`${base()}/jobs`).expect(404);
    await outsider.get(`${base()}/applications/${appRow.id}`).expect(404);
    // Even through their own workspace, ids from ours resolve to nothing.
    await outsider.get(`${base(otherWs)}/jobs/${job.id}`).expect(404);
    await outsider.get(`${base(otherWs)}/applications/${appRow.id}`).expect(404);
    await outsider.post(`${base(otherWs)}/applications`).set(H).send({ jobId: job.id }).expect(404);
    await outsider.post(`${base(otherWs)}/applications/${appRow.id}/transition`).set(H).send({ to: 'WITHDRAWN' }).expect(404);
  });

  it('refuses a CV version from another workspace', async () => {
    const outsiderId = (await prisma.user.findUniqueOrThrow({ where: { email: 'jobs-outsider@jobs.test' } })).id;
    const foreignCv = await seedCv(otherWs, outsiderId);
    const job = await newJob();
    await owner.post(`${base()}/applications`).set(H).send({ jobId: job.id, cvVersionId: foreignCv }).expect(404);
  });
});

describe('applications: pipeline', () => {
  async function ready(a: Agent = member) {
    const row = await newApplication(a);
    await a.post(`${base()}/applications/${row.id}/cover-letter`).set(H).send({}).expect(201);
    return row;
  }

  it('scores the match against the CV', async () => {
    const row = await newApplication();
    expect(row.matchScore).toBeGreaterThan(0);
    expect(row.matchScore).toBeLessThanOrEqual(100);
  });

  it('a member cannot approve (403)', async () => {
    const row = await ready();
    await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'PENDING_APPROVAL' }).expect(200);
    await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(403);
    await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'DRAFT', note: 'self-reject' }).expect(403);
    await viewer.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'WITHDRAWN' }).expect(403);
  });

  it('illegal transitions return 400', async () => {
    const row = await ready();
    await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'SUBMITTED' }).expect(400);
    await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(400);
    await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'NOPE' }).expect(400);
    // Requesting approval without a cover letter is refused too.
    const bare = await newApplication();
    await owner.post(`${base()}/applications/${bare.id}/transition`).set(H).send({ to: 'PENDING_APPROVAL' }).expect(400);
  });

  it('rejection needs a note and returns the application to draft', async () => {
    const row = await ready();
    await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'PENDING_APPROVAL' }).expect(200);
    await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'DRAFT' }).expect(400);
    const res = await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'DRAFT', note: 'Mention the design system' }).expect(200);
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.events.at(-1)).toMatchObject({ from: 'PENDING_APPROVAL', to: 'DRAFT', note: 'Mention the design system' });
  });

  it('runs draft → pending → approved → submitted with a timeline and audit rows', async () => {
    const row = await ready();
    await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'PENDING_APPROVAL' }).expect(200);
    // Approved content is frozen.
    await member.patch(`${base()}/applications/${row.id}`).set(H).send({ coverLetter: 'sneaky edit' }).expect(400);
    const approved = await owner.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', approvedById: ownerId });
    expect(approved.body.approvedAt).toBeTruthy();
    const submitted = await member.post(`${base()}/applications/${row.id}/transition`).set(H).send({ to: 'SUBMITTED' }).expect(200);
    expect(submitted.body.submittedAt).toBeTruthy();

    const detail = await viewer.get(`${base()}/applications/${row.id}`).expect(200);
    expect(detail.body.events.map((e: { from: string | null; to: string }) => [e.from, e.to])).toEqual([
      [null, 'DRAFT'], ['DRAFT', 'PENDING_APPROVAL'], ['PENDING_APPROVAL', 'APPROVED'], ['APPROVED', 'SUBMITTED'],
    ]);
    expect(detail.body.nextStatuses).toEqual([]); // viewers get no actions

    const audit = await prisma.auditLog.findMany({ where: { workspaceId: ws, metadata: { path: ['applicationId'], equals: row.id } } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining([
      'application.created', 'application.cover_letter_generated', 'application.status_changed', 'application.approved', 'application.submitted',
    ]));
  });
});

describe('applications: cover letter', () => {
  it('offline template names the company and invents no employer', async () => {
    const row = await newApplication();
    const res = await owner.post(`${base()}/applications/${row.id}/cover-letter`).set(H).send({}).expect(201);
    expect(res.body.coverSource).toBe('TEMPLATE'); // no ANTHROPIC_API_KEY in tests
    const letter: string = res.body.coverLetter;
    expect(letter).toContain('Acme Robotics');
    expect(letter).toContain('Frontend Engineer');
    expect(letter).toContain('Pathao');
    expect(letter).not.toMatch(/kubernetes|terraform/i); // asked for by the job, absent from the CV
    // Any "at <Employer>" must be the job's company or an employer from the CV.
    const employers = [...letter.matchAll(/\bat ([A-Z][\w&-]*(?: [A-Z][\w&-]*)*)/g)].map((m) => m[1]);
    for (const e of employers) expect(['Acme Robotics', 'Pathao']).toContain(e);
  });

  it('stays editable via PATCH while a draft', async () => {
    const row = await newApplication();
    const res = await owner.patch(`${base()}/applications/${row.id}`).set(H).send({ coverLetter: 'My own words.' }).expect(200);
    expect(res.body).toMatchObject({ coverLetter: 'My own words.', coverSource: 'MANUAL' });
  });
});

describe('applications: plan limits', () => {
  it('FREE workspaces get 402 past the monthly limit', async () => {
    const f = await signup(app, 'Jobs Free', 'jobs-free@jobs.test');
    const job = (await f.a.post(`/api/workspaces/${f.ws}/jobs`).set(H).send({ title: 'Role', company: 'Free Co', description: DESCRIPTION }).expect(201)).body;
    // Fill the month directly; the limit counts rows, not requests.
    await prisma.application.createMany({ data: Array.from({ length: 20 }, () => ({ workspaceId: f.ws, jobId: job.id })) });
    const res = await f.a.post(`/api/workspaces/${f.ws}/applications`).set(H).send({ jobId: job.id }).expect(402);
    expect(res.body.message).toMatch(/Upgrade to Pro/);
    // Last month's applications don't count.
    await prisma.application.updateMany({ where: { workspaceId: f.ws }, data: { createdAt: new Date(Date.UTC(2000, 0, 1)) } });
    await f.a.post(`/api/workspaces/${f.ws}/applications`).set(H).send({ jobId: job.id }).expect(201);
  });
});
