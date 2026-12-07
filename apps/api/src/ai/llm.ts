// Calls one configured model and returns JSON matching a zod schema. Pure transport: no DB, no Nest.
// Hosted providers have fixed base URLs; only OLLAMA/CUSTOM take a user URL, and the caller vets it first.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

export const PROVIDER_KINDS = ['OPENAI', 'ANTHROPIC', 'GEMINI', 'DEEPSEEK', 'OLLAMA', 'CUSTOM'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export interface ProviderDef {
  label: string;
  /** null = the user supplies it (OLLAMA has a default). */
  baseUrl: string | null;
  protocol: 'openai' | 'anthropic';
  keyRequired: boolean;
  /** json_schema where the provider documents it; json_object otherwise (schema goes in the prompt either way). */
  json: 'schema' | 'object';
  /** OpenAI reasoning models reject max_tokens/temperature. */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  keyUrl: string | null;
  note: string;
}

export const PROVIDER_DEFS: Record<ProviderKind, ProviderDef> = {
  OPENAI: {
    label: 'ChatGPT (OpenAI)', baseUrl: 'https://api.openai.com/v1', protocol: 'openai', keyRequired: true, json: 'schema',
    maxTokensParam: 'max_completion_tokens', keyUrl: 'https://platform.openai.com/api-keys',
    note: 'API usage is billed by OpenAI per token; a ChatGPT subscription is separate from API credit.',
  },
  ANTHROPIC: {
    label: 'Claude (Anthropic)', baseUrl: 'https://api.anthropic.com', protocol: 'anthropic', keyRequired: true, json: 'object',
    maxTokensParam: 'max_tokens', keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'API usage is billed by Anthropic per token.',
  },
  GEMINI: {
    label: 'Gemini (Google AI Studio)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'openai', keyRequired: true,
    json: 'object', maxTokensParam: 'max_tokens', keyUrl: 'https://aistudio.google.com/api-keys',
    note: 'Google AI Studio has a free tier with daily request limits; Google may use free-tier prompts to improve its products.',
  },
  DEEPSEEK: {
    label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', protocol: 'openai', keyRequired: true, json: 'object',
    maxTokensParam: 'max_tokens', keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'Low-cost pay-as-you-go API.',
  },
  OLLAMA: {
    label: 'Qwen / local model (Ollama)', baseUrl: null, protocol: 'openai', keyRequired: false, json: 'schema',
    maxTokensParam: 'max_tokens', keyUrl: null,
    note: 'Free and private: runs on the server machine. Slower on small computers.',
  },
  CUSTOM: {
    label: 'Other OpenAI-compatible API', baseUrl: null, protocol: 'openai', keyRequired: false, json: 'object',
    maxTokensParam: 'max_tokens', keyUrl: null,
    note: 'OpenRouter, Groq, Together, Mistral and others that speak the OpenAI chat format.',
  },
};

export const OLLAMA_DEFAULT_URL = 'http://localhost:11434/v1';

export interface ModelTarget { kind: ProviderKind; model: string; baseUrl: string; apiKey: string }
export interface CallOptions { maxTokens?: number; timeoutMs?: number; fetchImpl?: typeof fetch }

export class LlmError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

/** Small models often wrap JSON in prose or code fences; take the outermost object. */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in reply');
  return JSON.parse(t.slice(a, b + 1));
}

const withSchema = (system: string, jsonSchema: unknown) =>
  `${system}\n\nReply with one JSON object only (no prose, no code fences), matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;

async function openAiChat(t: ModelTarget, system: string, user: string, jsonSchema: unknown, o: CallOptions): Promise<string> {
  const d = PROVIDER_DEFS[t.kind];
  const body: Record<string, unknown> = {
    model: t.model,
    [d.maxTokensParam]: Math.min(o.maxTokens ?? 4000, 8000),
    response_format: d.json === 'schema' ? { type: 'json_schema', json_schema: { name: 'output', schema: jsonSchema } } : { type: 'json_object' },
    messages: [{ role: 'system', content: withSchema(system, jsonSchema) }, { role: 'user', content: user }],
  };
  if (d.maxTokensParam === 'max_tokens') body.temperature = 0.3;
  const res = await (o.fetchImpl ?? fetch)(`${t.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(t.apiKey ? { Authorization: `Bearer ${t.apiKey}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(o.timeoutMs ?? 180_000),
    redirect: 'error',
  });
  if (!res.ok) throw new LlmError(`${d.label} answered ${res.status}`, res.status);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? '';
}

async function anthropicChat(t: ModelTarget, system: string, user: string, jsonSchema: unknown, o: CallOptions): Promise<string> {
  const client = new Anthropic({ apiKey: t.apiKey, timeout: o.timeoutMs ?? 180_000, maxRetries: 1 });
  try {
    const res = await client.messages.create({
      model: t.model, max_tokens: Math.min(o.maxTokens ?? 4000, 16000),
      system: withSchema(system, jsonSchema), messages: [{ role: 'user', content: user }],
    });
    if (res.stop_reason === 'refusal') throw new LlmError('The model declined this request');
    return res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw new LlmError(`Claude answered ${e.status}`, e.status);
    throw e;
  }
}

/** One call, up to two tries when the JSON doesn't match the schema. Throws LlmError. */
export async function callStructured<S extends z.ZodType>(t: ModelTarget, schema: S, system: string, user: string, o: CallOptions = {}): Promise<z.infer<S>> {
  const jsonSchema = z.toJSONSchema(schema);
  let last = 'no usable answer';
  for (let attempt = 1; attempt <= 2; attempt++) {
    let text: string;
    try {
      text = PROVIDER_DEFS[t.kind].protocol === 'anthropic'
        ? await anthropicChat(t, system, user, jsonSchema, o)
        : await openAiChat(t, system, user, jsonSchema, o);
    } catch (e) {
      if (e instanceof LlmError) throw e;
      throw new LlmError(`${PROVIDER_DEFS[t.kind].label} unreachable (${(e as Error).name})`);
    }
    try {
      const parsed = schema.safeParse(extractJson(text));
      if (parsed.success) return parsed.data as z.infer<S>;
      last = 'answer did not match the expected format';
    } catch {
      last = 'answer was not JSON';
    }
  }
  throw new LlmError(`${PROVIDER_DEFS[t.kind].label}: ${last}`);
}

/** Model ids the key can use, newest-looking first. Throws LlmError on a bad key. */
export async function listModels(t: Omit<ModelTarget, 'model'>, o: { fetchImpl?: typeof fetch } = {}): Promise<string[]> {
  const d = PROVIDER_DEFS[t.kind];
  let ids: string[];
  if (d.protocol === 'anthropic') {
    try {
      const client = new Anthropic({ apiKey: t.apiKey, timeout: 15_000, maxRetries: 0 });
      const page = await client.models.list({ limit: 100 });
      ids = page.data.map((m) => m.id);
    } catch (e) {
      throw new LlmError(e instanceof Anthropic.APIError ? `Claude answered ${e.status}` : 'Claude unreachable', e instanceof Anthropic.APIError ? e.status : undefined);
    }
  } else {
    let res: Response;
    try {
      res = await (o.fetchImpl ?? fetch)(`${t.baseUrl}/models`, {
        headers: t.apiKey ? { Authorization: `Bearer ${t.apiKey}` } : {}, signal: AbortSignal.timeout(15_000), redirect: 'error',
      });
    } catch (e) {
      throw new LlmError(`${d.label} unreachable (${(e as Error).name})`);
    }
    if (!res.ok) throw new LlmError(`${d.label} answered ${res.status}`, res.status);
    const data = (await res.json()) as { data?: { id?: string }[] };
    // Gemini's compat endpoint prefixes ids with "models/"; the chat endpoint accepts them bare.
    ids = (data.data ?? []).map((m) => String(m.id ?? '').replace(/^models\//, '')).filter(Boolean);
  }
  // Chat-capable only: drop embeddings, audio, image, moderation and similar.
  const skip = /embed|whisper|tts|audio|dall-e|image|moderation|transcribe|realtime|search|computer-use|aqa|imagen|veo/i;
  return [...new Set(ids.filter((id) => !skip.test(id)))].sort().reverse().slice(0, 200);
}
