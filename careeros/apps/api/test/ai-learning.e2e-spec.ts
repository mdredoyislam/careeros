import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service';
import { addMember, bootApp, H, setPlan, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let owner: Awaited<ReturnType<typeof signup>>;
let member: Awaited<ReturnType<typeof signup>>;
let other: Awaited<ReturnType<typeof signup>>;
const realFetch = global.fetch;
const prompts: string[] = [];

// The workspace model and the search engine are faked; the prompt each draft was written from is recorded.
const fake = jest.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith('http://search.test/')) {
    return new Response(JSON.stringify({ results: [{ title: 'Acme Robotics', url: 'https://acme.test/about', content: 'Acme Robotics builds warehouse robots.' }] }), { status: 200 });
  }
  if (url.endsWith('/chat/completions')) {
    const body = JSON.parse(String(init?.body));
    prompts.push(body.messages[1].content);
    const letter = 'Dear Acme Robotics team, I am applying for the Frontend Engineer role. At Pathao I shipped a React design system used by 6 teams, and I work daily with React and TypeScript. I would welcome the chance to talk. Learn Owner';
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ coverLetter: letter }) } }] }), { status: 200 });
  }
  return realFetch(url, init);
});

const CV = {
  basics: { name: 'Learn Owner', headline: 'Frontend developer', email: 'learn-owner@learn.test', phone: '+880 1711 223344', links: ['https://linkedin.com/in/learn-owner'] },
  summary: 'I build web apps.', skills: ['React', 'TypeScript'],
  experience: [{ company: 'Pathao', title: 'Software Engineer', start: '2022', end: '', location: 'Dhaka', bullets: ['Shipped a React design system used by 6 teams.'] }],
  education: [], projects: [], certifications: [],
};

async function approvedLetter(u: typeof owner, company = 'Acme Robotics') {
  const cv = await prisma.cv.create({ data: { workspaceId: u.ws, title: 'CV', createdById: u.me.user.id } });
  const v = await prisma.cvVersion.create({ data: { cvId: cv.id, number: 1, content: CV, createdById: u.me.user.id } });
  const base = `/api/workspaces/${u.ws}`;
  const job = await u.a.post(`${base}/jobs`).set(H).send({ title: 'Frontend Engineer', company, description: 'React and TypeScript role building internal tools.' }).expect(201);
  const a = await u.a.post(`${base}/applications`).set(H).send({ jobId: job.body.id, cvVersionId: v.id }).expect(201);
  await u.a.post(`${base}/applications/${a.body.id}/cover-letter`).set(H).send({}).expect(201);
  await u.a.post(`${base}/applications/${a.body.id}/transition`).set(H).send({ to: 'PENDING_APPROVAL' }).expect(200);
  await u.a.post(`${base}/applications/${a.body.id}/transition`).set(H).send({ to: 'APPROVED' }).expect(200);
  return a.body.id as string;
}

const prev = { url: process.env.WEB_SEARCH_URL, brave: process.env.BRAVE_SEARCH_API_KEY };
beforeAll(async () => {
  process.env.WEB_SEARCH_URL = 'http://search.test';
  delete process.env.BRAVE_SEARCH_API_KEY;
  ({ app, prisma } = await bootApp());
  owner = await signup(app, 'Learn Owner', 'learn-owner@learn.test');
  member = await signup(app, 'Learn Member', 'learn-member@learn.test');
  other = await signup(app, 'Other Owner', 'other-owner@learn.test');
  await addMember(prisma, owner.ws, 'learn-member@learn.test', 'MEMBER');
  for (const u of [owner, other]) {
    await setPlan(prisma, u.ws, 'PRO');
    await prisma.aiProvider.create({ data: { workspaceId: u.ws, kind: 'OLLAMA', label: 'Qwen', model: 'qwen-test', baseUrl: 'http://localhost:11434/v1', createdById: u.me.user.id } });
  }
  global.fetch = fake as unknown as typeof fetch;
});
afterAll(async () => {
  global.fetch = realFetch;
  process.env.WEB_SEARCH_URL = prev.url;
  if (prev.brave !== undefined) process.env.BRAVE_SEARCH_API_KEY = prev.brave;
  await app?.close();
});

const learn = (u: typeof owner) => `/api/workspaces/${u.ws}/ai-learning`;

describe('learning from approved work', () => {
  it('defaults: learn on, web search and sharing off', async () => {
    const r = await owner.a.get(learn(owner)).expect(200);
    expect(r.body).toMatchObject({ learn: true, webSearch: false, shareForTraining: false, webSearchAvailable: true, examples: {}, shared: 0 });
  });

  it('an approved cover letter becomes an example for the next draft, in this workspace only', async () => {
    await approvedLetter(owner);
    expect(prompts.at(-1)).not.toContain('<examples>'); // nothing approved yet when the first was drafted
    const r = await owner.a.get(learn(owner)).expect(200);
    expect(r.body.examples).toEqual({ COVER_LETTER: 1 });
    expect(r.body.shared).toBe(0); // not opted in: no training copy
    expect(await prisma.aiExample.count({ where: { trainOutput: { not: null } } })).toBe(0);

    await approvedLetter(owner, 'Globex');
    expect(prompts.at(-1)).toContain('<examples>');
    expect(prompts.at(-1)).toContain('Frontend Engineer at Acme Robotics');

    // Another workspace never sees them.
    await approvedLetter(other);
    expect(prompts.at(-1)).not.toContain('<examples>');
  });

  it('web search adds untrusted snippets when turned on', async () => {
    await owner.a.patch(learn(owner)).set(H).send({ webSearch: true }).expect(200);
    await approvedLetter(owner, 'Initech');
    expect(prompts.at(-1)).toContain('<web_results>');
    expect(prompts.at(-1)).toContain('warehouse robots');
    expect(fake.mock.calls.some(([u]) => String(u).startsWith('http://search.test/search?') && String(u).includes('Initech'))).toBe(true);
  });

  it('only admins change settings', async () => {
    await member.a.patch(learn(owner)).set(H).send({ shareForTraining: true }).expect(403);
    await member.a.get(learn(owner)).expect(200);
    await other.a.get(learn(owner)).expect(404);
  });

  it('sharing for training keeps redacted copies; turning it off deletes them', async () => {
    await owner.a.patch(learn(owner)).set(H).send({ shareForTraining: true }).expect(200);
    await approvedLetter(owner, 'Umbrella');
    const row = await prisma.aiExample.findFirstOrThrow({ where: { workspaceId: owner.ws, trainOutput: { not: null } } });
    for (const t of [row.trainInput!, row.trainOutput!]) expect(t).not.toMatch(/Learn Owner|learn-owner@|1711|linkedin\.com/i);
    expect(row.trainInput).toContain('Pathao'); // the work facts stay

    const root = await signup(app, 'Root', 'root@learn.test');
    await prisma.user.update({ where: { email: 'root@learn.test' }, data: { isSuperAdmin: true } });
    await owner.a.get('/api/admin/ai-training/export.jsonl').expect(403);
    const exp = await root.a.get('/api/admin/ai-training/export.jsonl').expect(200);
    const lines = exp.text.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0].messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant']);

    await owner.a.patch(learn(owner)).set(H).send({ shareForTraining: false }).expect(200);
    expect(await prisma.aiExample.count({ where: { trainOutput: { not: null } } })).toBe(0);
    expect((await root.a.get('/api/admin/ai-training/export.jsonl').expect(200)).text).toBe('');
  });

  it('forget deletes every example', async () => {
    await member.a.patch(`${learn(owner)}/forget`).set(H).expect(403);
    const r = await owner.a.patch(`${learn(owner)}/forget`).set(H).expect(200);
    expect(r.body.examples).toEqual({});
  });
});
