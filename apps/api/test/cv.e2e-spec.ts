import type { INestApplication } from '@nestjs/common';
import { addMember, bootApp, H, setPlan, signup } from './helpers';
import type { PrismaService } from '../src/prisma/prisma.service';

let app: INestApplication;
let prisma: PrismaService;

const content = {
  basics: { name: 'Nadia Karim', headline: 'Backend Engineer', email: 'nadia@cv.test', phone: '+880 1811 000111', location: 'Dhaka', links: ['github.com/nadia'] },
  summary: 'Backend engineer with 5 years building Node.js and PostgreSQL services for logistics teams.',
  skills: ['Figma', 'PostgreSQL', 'Node.js', 'TypeScript'],
  experience: [{
    company: 'Chaldal', title: 'Backend Engineer', start: 'Feb 2021', end: 'Present', location: 'Dhaka',
    bullets: ['Designed internal admin screens in Figma', 'Built a TypeScript order service handling 50,000 orders per day', 'Cut PostgreSQL query time by 60% with targeted indexes'],
  }],
  education: [{ school: 'NSU', degree: 'BSc in CSE', start: '2014', end: '2018' }],
  projects: [],
  certifications: [],
};
const JD = 'We are hiring a Node.js engineer with TypeScript and PostgreSQL. Kubernetes and GraphQL are a plus.';

let owner: Awaited<ReturnType<typeof signup>>;
let other: Awaited<ReturnType<typeof signup>>;
let viewer: Awaited<ReturnType<typeof signup>>;
let cvId: string;
const base = () => `/api/workspaces/${owner.ws}/cvs`;

beforeAll(async () => {
  // Tailoring must take the deterministic path here regardless of the developer's environment.
  delete process.env.ANTHROPIC_API_KEY;
  ({ app, prisma } = await bootApp());
  owner = await signup(app, 'CV Owner', 'cv-owner@cv.test');
  other = await signup(app, 'CV Other', 'cv-other@cv.test');
  viewer = await signup(app, 'CV Viewer', 'cv-viewer@cv.test');
  await addMember(prisma, owner.ws, 'cv-viewer@cv.test', 'VIEWER');
  await setPlan(prisma, owner.ws, 'PRO');
});

afterAll(async () => {
  await app?.close();
});

describe('CV CRUD and versions', () => {
  it('creates a CV with version 1 and lists it', async () => {
    const res = await owner.a.post(base()).set(H).send({ title: 'Backend CV', template: 'modern', content }).expect(201);
    cvId = res.body.id;
    expect(res.body).toMatchObject({ title: 'Backend CV', template: 'modern', workspaceId: owner.ws });
    expect(res.body.latest).toMatchObject({ number: 1, source: 'MANUAL' });
    expect(res.body.latest.atsScore).toEqual(expect.any(Number));
    const list = await owner.a.get(base()).expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).toContain(cvId);
    expect(list.body[0]).toMatchObject({ versionCount: 1, latest: { number: 1 } });
  });

  it('rejects invalid input', async () => {
    await owner.a.post(base()).set(H).send({ title: '' }).expect(400);
    await owner.a.post(base()).set(H).send({ title: 'x', template: 'fancy' }).expect(400);
    await owner.a.post(base()).set(H).send({ title: 'x', extra: 1 }).expect(400);
    await owner.a.post(`${base()}/${cvId}/versions`).set(H).send({ content: { skills: 'not-an-array' } }).expect(400);
  });

  it('saves immutable versions with incrementing numbers', async () => {
    const v2 = await owner.a.post(`${base()}/${cvId}/versions`).set(H).send({ content: { ...content, summary: 'Updated summary.' }, note: 'Edit' }).expect(201);
    expect(v2.body).toMatchObject({ number: 2, source: 'MANUAL', note: 'Edit' });
    const v3 = await owner.a.post(`${base()}/${cvId}/versions`).set(H).send({ content }).expect(201);
    expect(v3.body.number).toBe(3);
    const versions = await owner.a.get(`${base()}/${cvId}/versions`).expect(200);
    expect(versions.body.map((v: { number: number }) => v.number)).toEqual([3, 2, 1]);
    const one = await owner.a.get(`${base()}/${cvId}/versions/2`).expect(200);
    expect(one.body.content.summary).toBe('Updated summary.');
    await owner.a.get(`${base()}/${cvId}/versions/99`).expect(404);
  });

  it('renames and changes template', async () => {
    const res = await owner.a.patch(`${base()}/${cvId}`).set(H).send({ title: 'Backend CV 2026', template: 'compact' }).expect(200);
    expect(res.body).toMatchObject({ title: 'Backend CV 2026', template: 'compact' });
  });

  it('duplicates a CV with its latest content', async () => {
    const res = await owner.a.post(`${base()}/${cvId}/duplicate`).set(H).send({}).expect(201);
    expect(res.body.title).toBe('Backend CV 2026 (copy)');
    expect(res.body.latest).toMatchObject({ number: 1 });
    expect(res.body.latest.content.experience[0].company).toBe('Chaldal');
  });

  it('records audit events', async () => {
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: owner.ws, action: { startsWith: 'cv.' } } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['cv.created', 'cv.version_saved', 'cv.updated', 'cv.duplicated']));
  });
});

describe('ATS score', () => {
  it('returns weighted checks and keyword matches', async () => {
    const res = await owner.a.post(`${base()}/${cvId}/score`).set(H).send({ jobDescription: JD }).expect(200);
    expect(res.body.score).toBeGreaterThanOrEqual(0);
    expect(res.body.score).toBeLessThanOrEqual(100);
    expect(res.body.checks.length).toBeGreaterThan(5);
    expect(res.body.checks[0]).toEqual(expect.objectContaining({ id: expect.any(String), label: expect.any(String), pass: expect.any(Boolean), weight: expect.any(Number), hint: expect.any(String) }));
    expect(res.body.keywords.found).toEqual(expect.arrayContaining(['Node.js', 'TypeScript', 'PostgreSQL']));
    expect(res.body.keywords.missing).toEqual(expect.arrayContaining(['Kubernetes', 'GraphQL']));
  });
});

describe('tailoring', () => {
  it('previews without saving', async () => {
    const before = (await owner.a.get(`${base()}/${cvId}/versions`)).body.length;
    const res = await owner.a.post(`${base()}/${cvId}/tailor`).set(H).send({ jobDescription: JD, preview: true }).expect(201);
    expect(res.body).toMatchObject({ source: 'RULES_TAILORED', version: null });
    expect((await owner.a.get(`${base()}/${cvId}/versions`)).body.length).toBe(before);
  });

  it('uses rules without an AI key and adds no new facts', async () => {
    const res = await owner.a.post(`${base()}/${cvId}/tailor`).set(H).send({ jobDescription: JD, jobTitle: 'Node.js Engineer' }).expect(201);
    expect(res.body.source).toBe('RULES_TAILORED');
    expect(res.body.version).toBe(4);
    const c = res.body.content;
    expect(c.skills[0]).not.toBe('Figma');
    expect([...c.skills].sort()).toEqual([...content.skills].sort());
    expect(c.skills).not.toContain('Kubernetes');
    expect(c.skills).not.toContain('GraphQL');
    expect([...c.experience[0].bullets].sort()).toEqual([...content.experience[0].bullets].sort());
    expect(c.experience[0]).toMatchObject({ company: 'Chaldal', title: 'Backend Engineer', start: 'Feb 2021' });
    expect(c.education).toEqual(content.education);
    const v = await owner.a.get(`${base()}/${cvId}/versions/4`).expect(200);
    expect(v.body).toMatchObject({ source: 'RULES_TAILORED', jobTitle: 'Node.js Engineer' });
  });

  it('a tailored save re-runs the fact guard', async () => {
    const forged = { ...content, skills: [...content.skills, 'Kubernetes'] };
    const res = await owner.a.post(`${base()}/${cvId}/versions`).set(H).send({ content: forged, source: 'AI_TAILORED' }).expect(201);
    expect(res.body.content.skills).not.toContain('Kubernetes');
    expect(res.body.reverted.join(' ')).toMatch(/Kubernetes/);
  });
});

describe('access control', () => {
  it('returns 404 to other workspaces', async () => {
    await other.a.get(base()).expect(404);
    await other.a.get(`${base()}/${cvId}`).expect(404);
    // Even through their own workspace path, the CV id doesn't resolve.
    await other.a.get(`/api/workspaces/${other.ws}/cvs/${cvId}`).expect(404);
    await other.a.post(`/api/workspaces/${other.ws}/cvs/${cvId}/versions`).set(H).send({ content }).expect(404);
    await other.a.delete(`/api/workspaces/${other.ws}/cvs/${cvId}`).set(H).expect(404);
  });

  it('lets a viewer read but not write', async () => {
    await viewer.a.get(base()).expect(200);
    await viewer.a.get(`${base()}/${cvId}/versions`).expect(200);
    await viewer.a.post(`${base()}/${cvId}/score`).set(H).send({}).expect(200);
    await viewer.a.post(base()).set(H).send({ title: 'Nope' }).expect(403);
    await viewer.a.post(`${base()}/${cvId}/versions`).set(H).send({ content }).expect(403);
    await viewer.a.post(`${base()}/${cvId}/tailor`).set(H).send({ jobDescription: JD }).expect(403);
    await viewer.a.patch(`${base()}/${cvId}`).set(H).send({ title: 'Nope' }).expect(403);
    await viewer.a.delete(`${base()}/${cvId}`).set(H).expect(403);
  });

  it('owner deletes a CV', async () => {
    const dup = await owner.a.post(`${base()}/${cvId}/duplicate`).set(H).send({ title: 'Temp' }).expect(201);
    await owner.a.delete(`${base()}/${dup.body.id}`).set(H).expect(204);
    await owner.a.get(`${base()}/${dup.body.id}`).expect(404);
    expect(await prisma.cvVersion.count({ where: { cvId: dup.body.id } })).toBe(0);
  });
});

describe('plan limits', () => {
  it('FREE workspaces get 402 past the CV limit, and FREE tailoring uses rules', async () => {
    const free = `/api/workspaces/${other.ws}/cvs`;
    const first = await other.a.post(free).set(H).send({ title: 'One', content }).expect(201);
    await other.a.post(free).set(H).send({ title: 'Two' }).expect(201);
    const res = await other.a.post(free).set(H).send({ title: 'Three' }).expect(402);
    expect(res.body.message).toMatch(/Upgrade to Pro/);
    await other.a.post(`${free}/${first.body.id}/duplicate`).set(H).send({}).expect(402);
    const t = await other.a.post(`${free}/${first.body.id}/tailor`).set(H).send({ jobDescription: JD }).expect(201);
    expect(t.body.source).toBe('RULES_TAILORED');
  });
});
