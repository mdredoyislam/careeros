import type { INestApplication } from '@nestjs/common';
import { join } from 'node:path';
import type { PrismaService } from '../src/prisma/prisma.service';
import { addMember, bootApp, H, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let owner: Awaited<ReturnType<typeof signup>>;
let viewer: Awaited<ReturnType<typeof signup>>;
const PDF = join(__dirname, 'fixtures/cv-sample.pdf');
const DOCX = join(__dirname, 'fixtures/cv-sample.docx');
const realFetch = global.fetch;

// The workspace's AI model is faked: it returns the real CV plus an invented job, skill and link.
const fake = jest.fn(async (url: string, init?: RequestInit) => {
  if (!url.endsWith('/chat/completions')) return realFetch(url, init);
  const content = JSON.stringify({
    basics: { name: 'Rahim Uddin', headline: 'Senior Backend Engineer', email: 'rahim.uddin@example.org', phone: '+880 1712 345678', location: 'Dhaka, Bangladesh', links: ['linkedin.com/in/rahim-uddin', 'https://evil.example.com'] },
    summary: 'Backend engineer with 6 years building payment APIs in Node.js and PostgreSQL.',
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Docker', 'AWS', 'Kubernetes'],
    experience: [
      { company: 'bKash', title: 'Senior Backend Engineer', start: 'Jan 2021', end: 'Present', location: 'Dhaka', bullets: ['Led the move of the settlement service to NestJS, cutting p95 latency by 40%', 'Built a Redis rate limiter used by 12 internal teams'] },
      { company: 'Pathao', title: 'Backend Engineer', start: '2018', end: '2020', location: '', bullets: ['Wrote the driver payout API'] },
      { company: 'Google', title: 'Staff Engineer', start: '2012', end: '2014', location: '', bullets: ['Scaled search to 900 million users'] },
    ],
    education: [{ school: 'BUET', degree: 'BSc in Computer Science and Engineering', start: '2014', end: '2018' }],
    projects: [], certifications: [],
  });
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
});

const freeModel = process.env.FREE_AI_MODEL;
beforeAll(async () => {
  // No server AI here (the local .env may point at a real Ollama); the second block adds a faked workspace model.
  process.env.FREE_AI_MODEL = '';
  ({ app, prisma } = await bootApp());
  owner = await signup(app, 'Import Owner', 'imp-owner@import.test');
  viewer = await signup(app, 'Import Viewer', 'imp-viewer@import.test');
  await addMember(prisma, owner.ws, 'imp-viewer@import.test', 'VIEWER');
});
afterAll(async () => {
  global.fetch = realFetch;
  process.env.FREE_AI_MODEL = freeModel;
  await app?.close();
});

const base = () => `/api/workspaces/${owner.ws}/cvs`;

describe('CV import (no AI: rules)', () => {
  let cvId: string;

  it('creates a CV from a PDF', async () => {
    const res = await owner.a.post(`${base()}/import`).set(H).attach('file', PDF);
    expect(res.status).toBe(201);
    cvId = res.body.id;
    expect(res.body.title).toBe('Rahim Uddin CV');
    expect(res.body.import.engine).toBe('rules');
    const c = res.body.latest.content;
    expect(c.basics.email).toBe('rahim.uddin@example.org');
    expect(c.experience.map((e: { company: string }) => e.company)).toEqual(['bKash', 'Pathao']);
    expect(c.experience[0].bullets).toHaveLength(2);
    expect(c.education[0].school).toBe('BUET');
  });

  it('updates an existing CV from a Word file as a new version', async () => {
    await owner.a.post(`${base()}/${cvId}/versions`).set(H)
      .send({ content: { basics: { name: 'Old Name' }, certifications: ['AWS Certified Developer'] } }).expect(201);
    const res = await owner.a.post(`${base()}/${cvId}/import`).set(H).attach('file', DOCX).expect(200);
    expect(res.body.number).toBe(3);
    expect(res.body.previous).toBe(2);
    expect(res.body.note).toBe('Updated from cv-sample.docx');
    expect(res.body.content.basics.name).toBe('Rahim Uddin');
    // The file has no certifications section, so the CV's are kept.
    expect(res.body.content.certifications).toEqual(['AWS Certified Developer']);
    expect(res.body.import.kept).toContain('certifications');
    const versions = await owner.a.get(`${base()}/${cvId}/versions`).expect(200);
    expect(versions.body).toHaveLength(3);
  });

  it('rejects files that are not CVs, and missing files', async () => {
    await owner.a.post(`${base()}/import`).set(H).attach('file', Buffer.from('MZ\0\0binary'), 'evil.exe').expect(400);
    await owner.a.post(`${base()}/import`).set(H).attach('file', Buffer.from('not a pdf at all, just text pretending'), 'cv.pdf').expect(400);
    const r = await owner.a.post(`${base()}/import`).set(H).expect(400);
    expect(r.body.message).toMatch(/Attach a CV file/);
  });

  it('rejects files over 5 MB', async () => {
    await owner.a.post(`${base()}/import`).set(H).attach('file', Buffer.alloc(6 * 1024 * 1024, 'a'), 'big.txt').expect(413);
  });

  // Small bodies: the server answers 403 before reading the upload, which can break a large pipe.
  it('viewers cannot import; CSRF header is required', async () => {
    const tiny = Buffer.from('Rahim Uddin\nBackend engineer with Node.js experience at bKash.');
    await viewer.a.post(`${base()}/import`).set(H).attach('file', tiny, 'cv.txt').expect(403);
    await viewer.a.post(`${base()}/${cvId}/import`).set(H).attach('file', tiny, 'cv.txt').expect(403);
    await owner.a.post(`${base()}/import`).attach('file', tiny, 'cv.txt').expect(403);
  });

  it('cannot update a CV in another workspace', async () => {
    const other = await signup(app, 'Other', 'imp-other@import.test');
    await other.a.post(`/api/workspaces/${other.ws}/cvs/${cvId}/import`).set(H).attach('file', PDF).expect(404);
  });

  it('audits imports', async () => {
    const logs = await prisma.auditLog.findMany({ where: { workspaceId: owner.ws, action: 'cv.imported' } });
    expect(logs).toHaveLength(2);
  });
});

describe('CV import with the workspace AI model', () => {
  it('uses the AI but drops what the file does not contain', async () => {
    await prisma.workspace.update({ where: { id: owner.ws }, data: { plan: 'PRO' } });
    await prisma.aiProvider.create({ data: { workspaceId: owner.ws, kind: 'OLLAMA', label: 'Qwen', model: 'qwen-test', baseUrl: 'http://localhost:11434/v1', createdById: owner.me.user.id } });
    global.fetch = fake as unknown as typeof fetch;
    const res = await owner.a.post(`${base()}/import`).set(H).field('title', 'From AI').attach('file', PDF).expect(201);
    global.fetch = realFetch;
    expect(fake).toHaveBeenCalled();
    expect(res.body.title).toBe('From AI');
    expect(res.body.import.engine).toBe('ai');
    const c = res.body.latest.content;
    expect(c.experience.map((e: { company: string }) => e.company)).toEqual(['bKash', 'Pathao']);
    expect(c.skills).not.toContain('Kubernetes');
    expect(c.basics.links).toEqual(['linkedin.com/in/rahim-uddin']);
    expect(res.body.import.dropped.length).toBeGreaterThanOrEqual(3);
  });
});
