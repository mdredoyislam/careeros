// Learning from approved work. Two separate uses, never mixed:
//  1. This workspace's own approved drafts become style examples in its next drafts (aiLearn, on by default).
//     Examples never leave the workspace.
//  2. Only when a workspace opts in (aiShareForTraining), a copy with personal details removed is kept for
//     fine-tuning the shared local model (scripts/train/). Turning sharing off deletes those copies.
import { BadRequestException, Body, Controller, Get, Global, Injectable, Logger, Module, Patch, Query, Res } from '@nestjs/common';
import { IsBoolean, IsOptional } from 'class-validator';
import type { Response } from 'express';
import type { AiExampleKind } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { CurrentUser, CurrentWorkspace, RequirePermission, SuperAdminOnly, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { webBlock, webSearch, webSearchConfig } from './web-search';

export type ExampleKind = AiExampleKind;
const KEEP_PER_KIND = 30;
const SHOW = 3;
const MAX_OUTPUT = 4000;

/** Personal details a training copy must not carry. Names come from the CV/profile; the patterns catch the rest. */
export function redact(text: string, names: string[] = []): string {
  let t = text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/https?:\/\/\S+|(?:www\.)?(?:linkedin\.com|github\.com)\/\S+/gi, '[link]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[phone]');
  const parts = [...new Set(names.flatMap((n) => [n, ...n.split(/\s+/)]).map((n) => n.trim()).filter((n) => n.length >= 3))]
    .sort((a, b) => b.length - a.length);
  for (const n of parts) t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '[name]');
  return t;
}

/** The style block added to a prompt. Examples guide tone and structure only; facts still come from the CV alone. */
export function examplesBlock(rows: { context: string; output: string }[]): string {
  if (!rows.length) return '';
  const body = rows.map((r, i) => `<example n="${i + 1}" for="${r.context.replace(/"/g, "'")}">\n${r.output.replace(/<\/?examples?\b[^>]*>/gi, '')}\n</example>`).join('\n');
  return [
    '<examples>', body, '</examples>',
    'These are drafts this user approved before. Match their tone, length and structure.',
    'Do not copy facts, names, companies or numbers from them: every fact must come from the current CV/input.',
  ].join('\n');
}

export interface LearnInput {
  workspaceId: string;
  kind: ExampleKind;
  refId: string;
  context: string;
  output: string;
  /** The prompt the draft is written from, for the redacted training copy. */
  prompt?: string;
  /** Names to strip from the training copy (candidate name, etc.). */
  names?: string[];
}

@Injectable()
export class AiLearningService {
  private log = new Logger('AiLearning');
  constructor(private prisma: PrismaService) {}

  private settings(workspaceId: string) {
    return this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { aiLearn: true, aiWebSearch: true, aiShareForTraining: true } });
  }

  /** Called after an approval. Never throws: learning must not break approving. */
  async remember(e: LearnInput): Promise<void> {
    try {
      const output = e.output.trim().slice(0, MAX_OUTPUT);
      if (output.length < 40) return;
      const s = await this.settings(e.workspaceId);
      if (!s || (!s.aiLearn && !s.aiShareForTraining)) return;
      const train = s.aiShareForTraining && e.prompt
        ? { trainInput: redact(e.prompt, e.names).slice(0, 30_000), trainOutput: redact(output, e.names) }
        : { trainInput: null, trainOutput: null };
      const context = e.context.trim().slice(0, 200);
      await this.prisma.aiExample.upsert({
        where: { kind_refId: { kind: e.kind, refId: e.refId } },
        create: { workspaceId: e.workspaceId, kind: e.kind, refId: e.refId, context, output, ...train },
        update: { context, output, ...train, createdAt: new Date() },
      });
      const old = await this.prisma.aiExample.findMany({
        where: { workspaceId: e.workspaceId, kind: e.kind }, orderBy: { createdAt: 'desc' }, skip: KEEP_PER_KIND, select: { id: true },
      });
      if (old.length) await this.prisma.aiExample.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    } catch (err) {
      this.log.warn(`could not keep an example: ${(err as Error).message}`);
    }
  }

  /** Extra prompt context for a new draft: this workspace's approved examples and, if on, web snippets. */
  async context(workspaceId: string, kind: ExampleKind, searchQuery?: string): Promise<{ text: string; examples: number; web: number }> {
    const s = await this.settings(workspaceId);
    if (!s) return { text: '', examples: 0, web: 0 };
    const rows = s.aiLearn
      ? await this.prisma.aiExample.findMany({ where: { workspaceId, kind }, orderBy: { createdAt: 'desc' }, take: SHOW, select: { context: true, output: true } })
      : [];
    let web: Awaited<ReturnType<typeof webSearch>> = [];
    const cfg = webSearchConfig();
    if (s.aiWebSearch && cfg && searchQuery?.trim()) {
      try { web = await webSearch(cfg, searchQuery); } catch (err) { this.log.warn(`web search failed: ${(err as Error).message}`); }
    }
    return { text: [examplesBlock(rows), webBlock(web)].filter(Boolean).join('\n\n'), examples: rows.length, web: web.length };
  }

  async status(workspaceId: string) {
    const s = await this.settings(workspaceId);
    const counts = await this.prisma.aiExample.groupBy({ by: ['kind'], where: { workspaceId }, _count: true });
    const shared = await this.prisma.aiExample.count({ where: { workspaceId, trainOutput: { not: null } } });
    return {
      learn: !!s?.aiLearn, webSearch: !!s?.aiWebSearch, shareForTraining: !!s?.aiShareForTraining,
      webSearchAvailable: !!webSearchConfig(),
      examples: Object.fromEntries(counts.map((c) => [c.kind, c._count])) as Partial<Record<ExampleKind, number>>,
      shared,
    };
  }

  async update(workspaceId: string, dto: { learn?: boolean; webSearch?: boolean; shareForTraining?: boolean }) {
    if (dto.webSearch && !webSearchConfig()) throw new BadRequestException('Web search is not set up on this server (WEB_SEARCH_URL or BRAVE_SEARCH_API_KEY)');
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        ...(dto.learn !== undefined ? { aiLearn: dto.learn } : {}),
        ...(dto.webSearch !== undefined ? { aiWebSearch: dto.webSearch } : {}),
        ...(dto.shareForTraining !== undefined ? { aiShareForTraining: dto.shareForTraining } : {}),
      },
    });
    // Withdrawing consent removes what was shared; forgetting removes the examples themselves.
    if (dto.shareForTraining === false) await this.prisma.aiExample.updateMany({ where: { workspaceId }, data: { trainInput: null, trainOutput: null } });
    if (dto.learn === false) await this.prisma.aiExample.deleteMany({ where: { workspaceId, trainOutput: null } });
  }

  async forget(workspaceId: string) {
    const r = await this.prisma.aiExample.deleteMany({ where: { workspaceId } });
    return { deleted: r.count };
  }

  /** Chat-format JSONL of redacted, opted-in examples, for scripts/train/. Only workspaces still opted in. */
  async *exportJsonl(kind?: ExampleKind): AsyncGenerator<string> {
    const system: Record<ExampleKind, string> = {
      COVER_LETTER: 'You write concise, specific cover letters using only facts from the CV. Plain text.',
      POST: "You write social media posts for a job seeker's profile using only the supplied topic and facts.",
      PROPOSAL: 'You write short Upwork proposals using only facts from the CV. Plain text.',
    };
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.aiExample.findMany({
        where: { trainOutput: { not: null }, trainInput: { not: null }, workspace: { aiShareForTraining: true }, ...(kind ? { kind } : {}) },
        orderBy: { id: 'asc' }, take: 200, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, kind: true, trainInput: true, trainOutput: true },
      });
      if (!rows.length) return;
      for (const r of rows) {
        yield `${JSON.stringify({ messages: [{ role: 'system', content: system[r.kind] }, { role: 'user', content: r.trainInput }, { role: 'assistant', content: r.trainOutput }] })}\n`;
      }
      cursor = rows[rows.length - 1].id;
    }
  }
}

class UpdateLearningDto {
  @IsOptional() @IsBoolean() learn?: boolean;
  @IsOptional() @IsBoolean() webSearch?: boolean;
  @IsOptional() @IsBoolean() shareForTraining?: boolean;
}

@Controller('workspaces/:workspaceId/ai-learning')
export class AiLearningController {
  constructor(private svc: AiLearningService, private audit: AuditService) {}

  @RequirePermission('content.read')
  @Get()
  status(@CurrentWorkspace() w: WorkspaceCtx) { return this.svc.status(w.id); }

  @RequirePermission('connections.manage')
  @Patch()
  async update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: UpdateLearningDto) {
    await this.svc.update(w.id, dto);
    await this.audit.record({ action: 'ai_learning.updated', actorId: u.id, workspaceId: w.id, target: w.id, metadata: { ...dto } });
    return this.svc.status(w.id);
  }

  @RequirePermission('connections.manage')
  @Patch('forget')
  async forget(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) {
    const r = await this.svc.forget(w.id);
    await this.audit.record({ action: 'ai_learning.forgotten', actorId: u.id, workspaceId: w.id, target: w.id, metadata: r });
    return this.svc.status(w.id);
  }
}

/** Platform operators only: the opted-in, redacted dataset for fine-tuning. */
@Controller('admin/ai-training')
export class AiTrainingExportController {
  constructor(private svc: AiLearningService, private audit: AuditService) {}

  @SuperAdminOnly()
  @Get('export.jsonl')
  async export(@CurrentUser() u: AuthUser, @Query('kind') kind: string | undefined, @Res() res: Response) {
    const k = kind && ['COVER_LETTER', 'POST', 'PROPOSAL'].includes(kind) ? (kind as ExampleKind) : undefined;
    await this.audit.record({ action: 'ai_training.exported', actorId: u.id, workspaceId: null, target: k ?? 'all', metadata: {} });
    res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="careeros-train.jsonl"');
    for await (const line of this.svc.exportJsonl(k)) res.write(line);
    res.end();
  }
}

@Global()
@Module({ controllers: [AiLearningController, AiTrainingExportController], providers: [AiLearningService], exports: [AiLearningService] })
export class AiLearningModule {}
