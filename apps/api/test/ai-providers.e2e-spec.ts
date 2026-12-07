import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../src/prisma/prisma.service';
import { addMember, bootApp, H, signup } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let owner: Awaited<ReturnType<typeof signup>>;
let member: Awaited<ReturnType<typeof signup>>;
const KEY = 'sk-test-Very-Secret-Key-123456';
const realFetch = global.fetch;

// Provider HTTP is faked; Nest's own supertest traffic does not go through global fetch.
const fake = jest.fn(async (url: string, init?: RequestInit) => {
  const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
  if (url.endsWith('/models')) {
    if (auth !== `Bearer ${KEY}`) return new Response('{"error":"bad key"}', { status: 401 });
    return new Response(JSON.stringify({ data: [{ id: 'gpt-chat-1' }, { id: 'text-embedding-3' }] }), { status: 200 });
  }
  if (url.endsWith('/chat/completions')) {
    const body = JSON.parse(String(init?.body));
    const content = body.messages[1].content.includes('{"ok": true}') ? '{"ok":true}' : '{"summary":"Frontend engineer building React products.","bullets":[]}';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }
  return realFetch(url, init);
});

beforeAll(async () => {
  ({ app, prisma } = await bootApp());
  owner = await signup(app, 'AI Owner', 'ai-owner@ai.test');
  member = await signup(app, 'AI Member', 'ai-member@ai.test');
  await addMember(prisma, owner.ws, 'ai-member@ai.test', 'MEMBER');
  global.fetch = fake as unknown as typeof fetch;
});
afterAll(async () => {
  global.fetch = realFetch;
  await app?.close();
});

const base = () => `/api/workspaces/${owner.ws}/ai-providers`;

describe('AI providers', () => {
  let id: string;

  it('shows the catalog with ChatGPT, Claude, Gemini, DeepSeek and local Qwen', async () => {
    const res = await member.a.get(`${base()}/catalog`).expect(200);
    expect(res.body.map((p: { kind: string }) => p.kind)).toEqual(['OPENAI', 'ANTHROPIC', 'GEMINI', 'DEEPSEEK', 'OLLAMA', 'CUSTOM']);
  });

  it('lists models for a key and rejects a bad key', async () => {
    const ok = await owner.a.post(`${base()}/models`).set(H).send({ kind: 'OPENAI', apiKey: KEY }).expect(200);
    expect(ok.body.models).toEqual(['gpt-chat-1']);
    const bad = await owner.a.post(`${base()}/models`).set(H).send({ kind: 'OPENAI', apiKey: 'wrong-key-0000' }).expect(400);
    expect(bad.body.message).toMatch(/rejected this API key/);
  });

  it('members cannot add models; hosted kinds need a key', async () => {
    await member.a.post(base()).set(H).send({ kind: 'OPENAI', apiKey: KEY, model: 'gpt-chat-1' }).expect(403);
    await owner.a.post(base()).set(H).send({ kind: 'GEMINI', model: 'gemini-x' }).expect(400);
  });

  it('stores the key write-only and never returns it', async () => {
    const res = await owner.a.post(base()).set(H).send({ kind: 'OPENAI', apiKey: KEY, model: 'gpt-chat-1' }).expect(201);
    id = res.body.id;
    expect(res.body).toMatchObject({ kind: 'OPENAI', model: 'gpt-chat-1', hasKey: true, label: 'ChatGPT (OpenAI)' });
    const list = await member.a.get(base()).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(KEY);
    expect(list.body.active).toMatchObject({ engine: 'workspace' });
    const row = await prisma.aiProvider.findUniqueOrThrow({ where: { id } });
    expect(row.keyEnc).not.toContain(KEY);
    const audit = await prisma.auditLog.findMany({ where: { workspaceId: owner.ws, action: { startsWith: 'ai_provider.' } } });
    expect(JSON.stringify(audit)).not.toContain(KEY);
  });

  it('refuses private-network and plain-http remote URLs for custom endpoints', async () => {
    await owner.a.post(base()).set(H).send({ kind: 'CUSTOM', model: 'x', baseUrl: 'https://10.0.0.5/v1' }).expect(400);
    await owner.a.post(base()).set(H).send({ kind: 'CUSTOM', model: 'x', baseUrl: 'http://example.com/v1' }).expect(400);
    await owner.a.post(base()).set(H).send({ kind: 'CUSTOM', model: 'x', baseUrl: 'https://user:pw@example.com/v1' }).expect(400);
  });

  it('allows a local Qwen through Ollama in development', async () => {
    const res = await owner.a.post(base()).set(H).send({ kind: 'OLLAMA', model: 'qwen2.5:3b' }).expect(201);
    expect(res.body).toMatchObject({ kind: 'OLLAMA', baseUrl: 'http://localhost:11434/v1', hasKey: false, priority: 1 });
  });

  it('tests a model with a real call', async () => {
    const res = await owner.a.post(`${base()}/${id}/test`).set(H).expect(200);
    expect(res.body.ok).toBe(true);
  });

  it('uses the workspace model for "Write with AI" on the Free plan', async () => {
    const cv = await owner.a.post(`/api/workspaces/${owner.ws}/cvs`).set(H).send({
      title: 'Main', content: { summary: 'Frontend engineer.', skills: ['React'], experience: [{ company: 'Acme', title: 'Engineer', bullets: ['Built React products'] }] },
    }).expect(201);
    const st = await owner.a.get(`/api/workspaces/${owner.ws}/cvs/ai-status`).expect(200);
    expect(st.body.engine).toBe('workspace');
    const res = await owner.a.post(`/api/workspaces/${owner.ws}/cvs/${cv.body.id}/write`).set(H).send({
      target: 'summary', content: { summary: 'Frontend engineer.', skills: ['React'], experience: [{ company: 'Acme', title: 'Engineer', bullets: ['Built React products'] }] },
    }).expect(200);
    expect(res.body).toMatchObject({ engine: 'workspace', summary: 'Frontend engineer building React products.' });
  });

  it('reorders, disables, rotates and removes', async () => {
    await owner.a.patch(`${base()}/${id}`).set(H).send({ priority: 5, enabled: false, apiKey: 'sk-new-Key-987654321' }).expect(200);
    const row = await prisma.aiProvider.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ priority: 5, enabled: false });
    await member.a.delete(`${base()}/${id}`).set(H).expect(403);
    await owner.a.delete(`${base()}/${id}`).set(H).expect(204);
    expect(await prisma.aiProvider.count({ where: { id } })).toBe(0);
  });

  it('is invisible to other workspaces', async () => {
    const other = await signup(app, 'AI Other', 'ai-other@ai.test');
    const res = await other.a.get(`/api/workspaces/${other.ws}/ai-providers`).expect(200);
    expect(res.body.providers).toEqual([]);
    await other.a.get(base()).expect(404);
  });
});
