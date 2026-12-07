import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { z } from 'zod';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { callStructured, LlmError, OLLAMA_DEFAULT_URL, PROVIDER_DEFS, type ModelTarget, type ProviderKind } from './llm';

export { extractJson } from './llm';

export const AI_MODEL = 'claude-opus-5-5';

/** No model configured or every model failed. Callers fall back to their deterministic path. */
export class AiUnavailableError extends Error {}

/** 'workspace' = the workspace's own provider; 'claude' / 'free' = server defaults. */
export type AiEngine = 'workspace' | 'claude' | 'free';
export interface AiOptions {
  effort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  /** Workspace plan. Server Claude is PRO only; workspace providers and the server free model work on every plan. */
  plan?: 'FREE' | 'PRO';
  /** Use this workspace's own providers first (their keys, their cost). */
  workspaceId?: string;
}

/** Server-wide free model behind an OpenAI-compatible endpoint: local Ollama by default. */
export interface FreeModelConfig { baseUrl: string; model: string; apiKey: string }

export function freeModelConfig(env: NodeJS.ProcessEnv = process.env): FreeModelConfig | null {
  const model = (env.FREE_AI_MODEL ?? '').trim();
  if (!model) return null;
  return {
    baseUrl: (env.FREE_AI_BASE_URL ?? '').trim().replace(/\/+$/, '') || OLLAMA_DEFAULT_URL,
    model, apiKey: (env.FREE_AI_API_KEY ?? '').trim(),
  };
}

/** Binds a provider key to its row, like Connection secrets. */
export const sealProviderKey = (id: string, key: string, hexKey: string) => encryptSecret(JSON.stringify({ p: id, k: key }), hexKey);
export function openProviderKey(id: string, blob: string, hexKey: string): string {
  const { p, k } = JSON.parse(decryptSecret(blob, hexKey)) as { p: string; k: string };
  if (p !== id) throw new Error('Key does not belong to this provider');
  return k;
}

interface Row { id: string; kind: string; model: string; baseUrl: string | null; keyEnc: string | null }

/**
 * Structured generation over: the workspace's own providers (ChatGPT, Claude, Gemini, DeepSeek, Qwen/Ollama, …,
 * tried in priority order), then the server's Claude (PRO, ANTHROPIC_API_KEY), then the server's free model
 * (FREE_AI_MODEL). Every feature that uses it must also work without any of them (offline rules).
 */
@Injectable()
export class AiService {
  private log = new Logger('AI');
  private client: Anthropic | null;
  private free: FreeModelConfig | null;
  private hexKey: string;

  constructor(private prisma?: PrismaService) {
    // Only an explicit key enables server Claude; we never pick up a developer's personal CLI login here.
    this.client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;
    this.free = freeModelConfig();
    this.hexKey = process.env.ENCRYPTION_KEY ?? '';
  }

  get enabled() {
    return !!this.client || !!this.free;
  }

  /** Server default for a plan, ignoring workspace providers. */
  engineFor(plan: 'FREE' | 'PRO' = 'PRO'): 'claude' | 'free' | null {
    if (plan === 'PRO' && this.client) return 'claude';
    return this.free ? 'free' : null;
  }

  private async rows(workspaceId: string): Promise<Row[]> {
    if (!this.prisma) return [];
    return this.prisma.aiProvider.findMany({
      where: { workspaceId, enabled: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, kind: true, model: true, baseUrl: true, keyEnc: true },
    });
  }

  /** What this workspace will use first, or null for offline rules. */
  async engineForWorkspace(workspaceId: string, plan: 'FREE' | 'PRO'): Promise<{ engine: AiEngine; label: string } | null> {
    const [first] = await this.rows(workspaceId);
    if (first) return { engine: 'workspace', label: `${PROVIDER_DEFS[first.kind as ProviderKind].label} · ${first.model}` };
    const e = this.engineFor(plan);
    if (e === 'claude') return { engine: e, label: 'Claude (server)' };
    if (e === 'free') return { engine: e, label: `${this.free!.model} (server, free)` };
    return null;
  }

  /** For the UI: what each plan gets on this server. */
  status() {
    return { pro: this.engineFor('PRO'), free: this.engineFor('FREE'), freeModel: this.free?.model ?? null };
  }

  target(r: Row): ModelTarget {
    const kind = r.kind as ProviderKind;
    const d = PROVIDER_DEFS[kind];
    return {
      kind, model: r.model,
      baseUrl: (d.baseUrl ?? r.baseUrl ?? OLLAMA_DEFAULT_URL).replace(/\/+$/, ''),
      apiKey: r.keyEnc ? openProviderKey(r.id, r.keyEnc, this.hexKey) : '',
    };
  }

  async structured<S extends z.ZodType>(schema: S, system: string, user: string, opts: AiOptions = {}): Promise<z.infer<S>> {
    if (opts.workspaceId) {
      for (const r of await this.rows(opts.workspaceId)) {
        try {
          const out = await callStructured(this.target(r), schema, system, user, { maxTokens: opts.maxTokens });
          await this.prisma!.aiProvider.updateMany({ where: { id: r.id }, data: { lastUsedAt: new Date(), lastError: null } });
          return out;
        } catch (e) {
          const msg = e instanceof LlmError ? e.message : 'Unexpected error';
          this.log.warn(`workspace provider ${r.kind} failed: ${msg}`);
          await this.prisma!.aiProvider.updateMany({ where: { id: r.id }, data: { lastError: msg.slice(0, 300) } });
        }
      }
    }
    const engine = this.engineFor(opts.plan);
    if (!engine) throw new AiUnavailableError('No AI model is configured');
    if (engine === 'claude') return this.claude(schema, system, user, opts);
    try {
      return await callStructured({ kind: 'OLLAMA', model: this.free!.model, baseUrl: this.free!.baseUrl, apiKey: this.free!.apiKey }, schema, system, user, { maxTokens: opts.maxTokens });
    } catch (e) {
      this.log.warn(`server free model failed: ${(e as Error).message}`);
      throw new AiUnavailableError('Free model gave no usable answer');
    }
  }

  private async claude<S extends z.ZodType>(schema: S, system: string, user: string, opts: AiOptions): Promise<z.infer<S>> {
    try {
      const res = await this.client!.beta.messages.parse({
        model: AI_MODEL,
        max_tokens: opts.maxTokens ?? 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: opts.effort ?? 'medium', format: betaZodOutputFormat(schema) },
        system,
        messages: [{ role: 'user', content: user }],
      });
      if (res.stop_reason === 'refusal') throw new AiUnavailableError('The model declined this request');
      if (res.parsed_output == null) throw new AiUnavailableError(`No structured output (stop_reason ${res.stop_reason})`);
      return res.parsed_output as z.infer<S>;
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      if (e instanceof Anthropic.AuthenticationError) this.log.error('ANTHROPIC_API_KEY was rejected');
      else if (e instanceof Anthropic.RateLimitError) this.log.warn('Claude rate limit hit');
      else if (e instanceof Anthropic.APIError) this.log.error(`Claude API error ${e.status}: ${e.message}`);
      else this.log.error(`Claude call failed: ${(e as Error).message}`);
      throw new AiUnavailableError('AI request failed');
    }
  }
}

@Global()
@Module({ providers: [AiService], exports: [AiService] })
export class AiModule {}
