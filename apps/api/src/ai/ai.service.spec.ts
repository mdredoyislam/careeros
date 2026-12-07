import { z } from 'zod';
import { AiService, AiUnavailableError, freeModelConfig, openProviderKey, sealProviderKey } from './ai.service';
import { callStructured, extractJson, listModels, LlmError } from './llm';

const schema = z.object({ summary: z.string(), bullets: z.array(z.string()) });
const KEY = 'a'.repeat(64);

function service(env: Record<string, string | undefined>, prisma?: unknown) {
  const saved = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_API_KEY: '', FREE_AI_MODEL: '', FREE_AI_BASE_URL: '', FREE_AI_API_KEY: '', ENCRYPTION_KEY: KEY }, env);
  try { return new AiService(prisma as never); } finally { process.env = saved; }
}
const reply = (content: string, status = 200) => ({ ok: status < 400, status, json: async () => ({ choices: [{ message: { content } }] }) }) as unknown as Response;

describe('helpers', () => {
  it('free model is off without FREE_AI_MODEL and defaults to local Ollama', () => {
    expect(freeModelConfig({})).toBeNull();
    expect(freeModelConfig({ FREE_AI_MODEL: 'qwen2.5:3b' })).toEqual({ baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:3b', apiKey: '' });
  });

  it('extracts JSON from fenced or chatty replies', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":2} hope that helps')).toEqual({ a: 2 });
    expect(() => extractJson('no json')).toThrow();
  });

  it('seals a provider key to its row', () => {
    const blob = sealProviderKey('p1', 'sk-secret', KEY);
    expect(blob).not.toContain('sk-secret');
    expect(openProviderKey('p1', blob, KEY)).toBe('sk-secret');
    expect(() => openProviderKey('p2', blob, KEY)).toThrow();
  });
});

describe('callStructured', () => {
  it('sends OpenAI-style requests with the right auth and token field per provider', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply('{"summary":"ok","bullets":[]}'); }) as unknown as typeof fetch;
    await callStructured({ kind: 'OPENAI', model: 'gpt-x', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-1' }, schema, 's', 'u', { fetchImpl: f });
    await callStructured({ kind: 'GEMINI', model: 'gemini-x', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: 'g-1' }, schema, 's', 'u', { fetchImpl: f });
    await callStructured({ kind: 'OLLAMA', model: 'qwen2.5:3b', baseUrl: 'http://localhost:11434/v1', apiKey: '' }, schema, 's', 'u', { fetchImpl: f });
    const [o, g, q] = calls.map((c) => ({ url: c.url, h: c.init.headers as Record<string, string>, b: JSON.parse(String(c.init.body)) }));
    expect(o.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(o.h.Authorization).toBe('Bearer sk-1');
    expect(o.b.max_completion_tokens).toBeDefined();
    expect(o.b.max_tokens).toBeUndefined();
    expect(o.b.response_format.type).toBe('json_schema');
    expect(g.b.response_format.type).toBe('json_object');
    expect(g.b.max_tokens).toBeDefined();
    expect(q.h.Authorization).toBeUndefined();
  });

  it('retries once on a schema mismatch, then throws LlmError', async () => {
    const f = jest.fn(async () => reply('{"summary":1}'));
    await expect(callStructured({ kind: 'DEEPSEEK', model: 'm', baseUrl: 'https://api.deepseek.com', apiKey: 'k' }, schema, 's', 'u', { fetchImpl: f as unknown as typeof fetch }))
      .rejects.toBeInstanceOf(LlmError);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not retry an HTTP error', async () => {
    const f = jest.fn(async () => reply('', 401));
    await expect(callStructured({ kind: 'OPENAI', model: 'm', baseUrl: 'https://api.openai.com/v1', apiKey: 'bad' }, schema, 's', 'u', { fetchImpl: f as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 401 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('lists chat models and drops embeddings / audio, stripping Gemini prefixes', async () => {
    const f = (async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'models/gemini-flash' }, { id: 'models/text-embedding-004' }, { id: 'models/imagen-4' }] }) })) as unknown as typeof fetch;
    await expect(listModels({ kind: 'GEMINI', baseUrl: 'https://x', apiKey: 'k' }, { fetchImpl: f })).resolves.toEqual(['gemini-flash']);
  });
});

describe('AiService routing', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('server Claude is PRO only; the server free model serves every plan', () => {
    const both = service({ ANTHROPIC_API_KEY: 'sk-test', FREE_AI_MODEL: 'qwen2.5:3b' });
    expect(both.engineFor('PRO')).toBe('claude');
    expect(both.engineFor('FREE')).toBe('free');
    expect(service({ ANTHROPIC_API_KEY: 'sk-test' }).engineFor('FREE')).toBeNull();
    expect(service({}).engineFor('PRO')).toBeNull();
  });

  it('tries workspace providers in priority order, then the server free model', async () => {
    const rows = [
      { id: 'p1', kind: 'OPENAI', model: 'gpt-x', baseUrl: null, keyEnc: sealProviderKey('p1', 'sk-1', KEY) },
      { id: 'p2', kind: 'OLLAMA', model: 'qwen2.5:3b', baseUrl: 'http://localhost:11434/v1', keyEnc: null },
    ];
    const updates: unknown[] = [];
    const prisma = { aiProvider: { findMany: jest.fn(async () => rows), updateMany: jest.fn(async (a: unknown) => { updates.push(a); return { count: 1 }; }) } };
    const urls: string[] = [];
    global.fetch = jest.fn(async (url: string) => {
      urls.push(url);
      return url.startsWith('https://api.openai.com') ? reply('', 429) : reply('{"summary":"from qwen","bullets":[]}');
    }) as unknown as typeof fetch;
    const ai = service({}, prisma);
    await expect(ai.structured(schema, 's', 'u', { workspaceId: 'w', plan: 'FREE' })).resolves.toEqual({ summary: 'from qwen', bullets: [] });
    expect(urls).toEqual(['https://api.openai.com/v1/chat/completions', 'http://localhost:11434/v1/chat/completions']);
    expect(JSON.stringify(updates)).toContain('answered 429');
    await expect(ai.engineForWorkspace('w', 'FREE')).resolves.toMatchObject({ engine: 'workspace', label: expect.stringContaining('ChatGPT') });
  });

  it('with no provider and no server model, callers get AiUnavailableError', async () => {
    const prisma = { aiProvider: { findMany: jest.fn(async () => []), updateMany: jest.fn() } };
    await expect(service({}, prisma).structured(schema, 's', 'u', { workspaceId: 'w', plan: 'PRO' })).rejects.toBeInstanceOf(AiUnavailableError);
  });
});
