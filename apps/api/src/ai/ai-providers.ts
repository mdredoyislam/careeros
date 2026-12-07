// Workspace AI models: bring your own ChatGPT / Claude / Gemini / DeepSeek key, or a local Qwen via Ollama.
// Keys are write-only (sealed to their row, never returned). Only admins manage them; anyone can see what is used.
import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import type { Env } from '../config/env';
import { assertPublicUrl, UnsafeUrlError } from '../jobs/net-guard';
import { PrismaService } from '../prisma/prisma.service';
import { AiService, sealProviderKey } from './ai.service';
import { callStructured, LlmError, listModels, OLLAMA_DEFAULT_URL, PROVIDER_DEFS, PROVIDER_KINDS, type ProviderKind } from './llm';

const MAX_PROVIDERS = 10;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ProbeDto {
  @IsIn(PROVIDER_KINDS) kind: ProviderKind;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(400) apiKey?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) baseUrl?: string;
}
class CreateProviderDto extends ProbeDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) model: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) label?: string;
}
class UpdateProviderDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) model?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) label?: string;
  @IsOptional() @Transform(trim) @IsString() @MinLength(8) @MaxLength(400) apiKey?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) priority?: number;
}

const Ping = z.object({ ok: z.boolean() });
const pub = (r: { id: string; kind: string; label: string; model: string; baseUrl: string | null; keyEnc: string | null; priority: number; enabled: boolean; lastError: string | null; lastUsedAt: Date | null; createdAt: Date }) => ({
  id: r.id, kind: r.kind, label: r.label, model: r.model, baseUrl: r.baseUrl, hasKey: !!r.keyEnc,
  priority: r.priority, enabled: r.enabled, lastError: r.lastError, lastUsedAt: r.lastUsedAt, createdAt: r.createdAt,
});

@Injectable()
export class AiProvidersService {
  constructor(private prisma: PrismaService, private audit: AuditService, private ai: AiService, private config: ConfigService<Env, true>) {}

  private get hexKey() { return this.config.get('ENCRYPTION_KEY', { infer: true }); }
  private get dev() { return this.config.get('NODE_ENV', { infer: true }) !== 'production'; }

  /** Hosted providers: fixed URL. Ollama/custom: the user's URL, public only (localhost allowed outside production). */
  private async baseUrlFor(kind: ProviderKind, raw?: string): Promise<string | null> {
    const d = PROVIDER_DEFS[kind];
    if (d.baseUrl) return null;
    const url = (raw || (kind === 'OLLAMA' ? OLLAMA_DEFAULT_URL : '')).replace(/\/+$/, '');
    if (!url) throw new BadRequestException('Enter the API base URL (it usually ends in /v1)');
    let u: URL;
    try { u = new URL(url); } catch { throw new BadRequestException('That base URL is not valid'); }
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new BadRequestException('Use an http(s) URL without a username or password');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (local && this.dev) return url;
    if (u.protocol !== 'https:') throw new BadRequestException('Remote model servers must use https');
    try { await assertPublicUrl(url); } catch (e) {
      if (e instanceof UnsafeUrlError) throw new BadRequestException('That address points to a private network and is not allowed');
      throw new BadRequestException('Could not resolve that host');
    }
    return url;
  }

  private keyFor(kind: ProviderKind, key?: string) {
    if (PROVIDER_DEFS[kind].keyRequired && !key) throw new BadRequestException(`${PROVIDER_DEFS[kind].label} needs an API key`);
    return key ?? '';
  }

  catalog() {
    return PROVIDER_KINDS.map((k) => ({ kind: k, ...PROVIDER_DEFS[k], defaultBaseUrl: k === 'OLLAMA' ? OLLAMA_DEFAULT_URL : PROVIDER_DEFS[k].baseUrl }));
  }

  async list(workspaceId: string, plan: 'FREE' | 'PRO') {
    const rows = await this.prisma.aiProvider.findMany({ where: { workspaceId }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
    return { providers: rows.map(pub), active: await this.ai.engineForWorkspace(workspaceId, plan), server: this.ai.status() };
  }

  /** Lists the models a key can use, before saving it. */
  async models(dto: ProbeDto) {
    const baseUrl = (await this.baseUrlFor(dto.kind, dto.baseUrl)) ?? PROVIDER_DEFS[dto.kind].baseUrl!;
    try {
      return { models: await listModels({ kind: dto.kind, baseUrl, apiKey: this.keyFor(dto.kind, dto.apiKey) }) };
    } catch (e) {
      throw new BadRequestException(e instanceof LlmError ? (e.status === 401 || e.status === 403 || e.status === 400 ? 'The provider rejected this API key' : e.message) : 'Could not reach the provider');
    }
  }

  async create(actorId: string, workspaceId: string, dto: CreateProviderDto) {
    if ((await this.prisma.aiProvider.count({ where: { workspaceId } })) >= MAX_PROVIDERS) throw new BadRequestException(`Up to ${MAX_PROVIDERS} AI models per workspace`);
    const baseUrl = await this.baseUrlFor(dto.kind, dto.baseUrl);
    const key = this.keyFor(dto.kind, dto.apiKey);
    const last = await this.prisma.aiProvider.findFirst({ where: { workspaceId }, orderBy: { priority: 'desc' }, select: { priority: true } });
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.aiProvider.create({
        data: {
          workspaceId, kind: dto.kind, model: dto.model, baseUrl, createdById: actorId,
          label: dto.label || PROVIDER_DEFS[dto.kind].label, priority: last ? Math.min(last.priority + 1, 100) : 0,
        },
      });
      return key ? tx.aiProvider.update({ where: { id: r.id }, data: { keyEnc: sealProviderKey(r.id, key, this.hexKey) } }) : r;
    });
    await this.audit.record({ action: 'ai_provider.added', actorId, workspaceId, target: row.id, metadata: { kind: row.kind, model: row.model } });
    return pub(row);
  }

  private async find(workspaceId: string, id: string) {
    const r = await this.prisma.aiProvider.findFirst({ where: { id, workspaceId } });
    if (!r) throw new NotFoundException('AI model not found');
    return r;
  }

  async update(actorId: string, workspaceId: string, id: string, dto: UpdateProviderDto) {
    const r = await this.find(workspaceId, id);
    const row = await this.prisma.aiProvider.update({
      where: { id: r.id },
      data: {
        ...(dto.model !== undefined ? { model: dto.model } : {}),
        ...(dto.label !== undefined ? { label: dto.label || PROVIDER_DEFS[r.kind as ProviderKind].label } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.apiKey ? { keyEnc: sealProviderKey(r.id, dto.apiKey, this.hexKey), lastError: null } : {}),
      },
    });
    await this.audit.record({
      action: 'ai_provider.updated', actorId, workspaceId, target: r.id,
      metadata: { kind: r.kind, fields: Object.keys(dto).map((k) => (k === 'apiKey' ? 'apiKey(rotated)' : k)) },
    });
    return pub(row);
  }

  async remove(actorId: string, workspaceId: string, id: string) {
    const r = await this.find(workspaceId, id);
    await this.prisma.aiProvider.delete({ where: { id: r.id } });
    await this.audit.record({ action: 'ai_provider.removed', actorId, workspaceId, target: r.id, metadata: { kind: r.kind, model: r.model } });
  }

  /** One tiny real call, so the user knows the key + model pair works before relying on it. */
  async test(workspaceId: string, id: string) {
    const r = await this.find(workspaceId, id);
    const started = Date.now();
    try {
      await callStructured(this.ai.target(r), Ping, 'You are a health check.', 'Reply with {"ok": true}.', { maxTokens: 50, timeoutMs: 90_000 });
      await this.prisma.aiProvider.updateMany({ where: { id: r.id }, data: { lastError: null, lastUsedAt: new Date() } });
      return { ok: true, ms: Date.now() - started };
    } catch (e) {
      const message = e instanceof LlmError ? e.message : 'Unexpected error';
      await this.prisma.aiProvider.updateMany({ where: { id: r.id }, data: { lastError: message.slice(0, 300) } });
      return { ok: false, ms: Date.now() - started, message };
    }
  }
}

@Controller('workspaces/:workspaceId/ai-providers')
export class AiProvidersController {
  constructor(private svc: AiProvidersService, private prisma: PrismaService) {}

  @RequirePermission('content.read')
  @Get('catalog')
  catalog() { return this.svc.catalog(); }

  @RequirePermission('content.read')
  @Get()
  async list(@CurrentWorkspace() w: WorkspaceCtx) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: w.id }, select: { plan: true } });
    return this.svc.list(w.id, ws.plan);
  }

  @RequirePermission('connections.manage')
  @HttpCode(200)
  @Post('models')
  models(@Body() dto: ProbeDto) { return this.svc.models(dto); }

  @RequirePermission('connections.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateProviderDto) { return this.svc.create(u.id, w.id, dto); }

  @RequirePermission('connections.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: UpdateProviderDto) { return this.svc.update(u.id, w.id, id, dto); }

  @RequirePermission('connections.manage')
  @HttpCode(204)
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) { return this.svc.remove(u.id, w.id, id); }

  @RequirePermission('connections.manage')
  @HttpCode(200)
  @Post(':id/test')
  test(@CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) { return this.svc.test(w.id, id); }
}

@Module({ controllers: [AiProvidersController], providers: [AiProvidersService] })
export class AiProvidersModule {}
