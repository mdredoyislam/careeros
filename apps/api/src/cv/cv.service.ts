import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PLAN_LIMITS, withinLimit } from '@careeros/shared';
import type { Prisma } from '@prisma/client';
import { AiService, AiUnavailableError } from '../ai/ai.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { atsScore } from './ats';
import { aiTailorSchema, cvContentSchema, cvText, emptyContent, type CvContent, type CvTemplate } from './cv.schema';
import { guardTailored } from './guard';
import { applyAiOutput, rulesTailor, TAILOR_SYSTEM, tailorPrompt } from './tailor';
import { aiImportSchema, better, extractText, fitSchema, IMPORT_SYSTEM, ImportError, importGuard, importPrompt, mergeImport, rulesParse, type UploadedFile } from './import';
import { aiWriteSchema, guardWrite, WRITE_SYSTEM, writePrompt, type WriteTarget } from './write';

type Source = 'MANUAL' | 'AI_TAILORED' | 'RULES_TAILORED';
const latest = { orderBy: { number: 'desc' as const }, take: 1, select: { number: true, atsScore: true, source: true, createdAt: true } };
const versionBrief = { id: true, number: true, atsScore: true, source: true, jobTitle: true, note: true, createdAt: true, createdBy: { select: { id: true, name: true } } } as const;

function parseContent(raw: unknown): CvContent {
  const r = cvContentSchema.safeParse(raw ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.slice(0, 5).map((i) => `content.${i.path.join('.')}: ${i.message}`));
  return r.data;
}

@Injectable()
export class CvService {
  private log = new Logger('CV');
  constructor(private prisma: PrismaService, private audit: AuditService, private ai: AiService) {}

  list(workspaceId: string) {
    return this.prisma.cv.findMany({
      where: { workspaceId }, orderBy: { updatedAt: 'desc' },
      include: { versions: latest, createdBy: { select: { id: true, name: true } }, _count: { select: { versions: true } } },
    }).then((rows) => rows.map(({ versions, _count, ...cv }) => ({ ...cv, latest: versions[0] ?? null, versionCount: _count.versions })));
  }

  private async cv(workspaceId: string, cvId: string) {
    const cv = await this.prisma.cv.findFirst({ where: { id: cvId, workspaceId } });
    if (!cv) throw new NotFoundException('CV not found');
    return cv;
  }

  private async version(workspaceId: string, cvId: string, number?: number) {
    const v = await this.prisma.cvVersion.findFirst({
      where: { cvId, cv: { workspaceId }, ...(number ? { number } : {}) }, orderBy: { number: 'desc' },
    });
    if (!v) throw new NotFoundException('Version not found');
    return { ...v, content: parseContent(v.content) };
  }

  private async assertCanCreate(workspaceId: string) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const count = await this.prisma.cv.count({ where: { workspaceId } });
    if (!withinLimit(ws.plan, 'cvs', count)) throw new HttpException('Upgrade to Pro to create more CVs', 402);
  }

  async get(workspaceId: string, cvId: string) {
    const cv = await this.cv(workspaceId, cvId);
    const v = await this.version(workspaceId, cvId);
    return { ...cv, latest: v };
  }

  async create(actorId: string, workspaceId: string, dto: { title: string; template?: CvTemplate; content?: unknown }) {
    await this.assertCanCreate(workspaceId);
    const content = dto.content ? parseContent(dto.content) : emptyContent();
    const cv = await this.prisma.cv.create({
      data: {
        workspaceId, title: dto.title, template: dto.template ?? 'classic', createdById: actorId,
        versions: { create: { number: 1, content: content as Prisma.InputJsonValue, atsScore: atsScore(content).score, createdById: actorId, note: 'Created' } },
      },
    });
    await this.audit.record({ action: 'cv.created', actorId, workspaceId, target: cv.id, metadata: { title: cv.title } });
    return this.get(workspaceId, cv.id);
  }

  async update(actorId: string, workspaceId: string, cvId: string, dto: { title?: string; template?: CvTemplate }) {
    await this.cv(workspaceId, cvId);
    await this.prisma.cv.updateMany({ where: { id: cvId, workspaceId }, data: dto });
    await this.audit.record({ action: 'cv.updated', actorId, workspaceId, target: cvId, metadata: dto });
    return this.get(workspaceId, cvId);
  }

  async remove(actorId: string, workspaceId: string, cvId: string) {
    const { count } = await this.prisma.cv.deleteMany({ where: { id: cvId, workspaceId } });
    if (!count) throw new NotFoundException('CV not found');
    await this.audit.record({ action: 'cv.deleted', actorId, workspaceId, target: cvId });
  }

  async duplicate(actorId: string, workspaceId: string, cvId: string, title?: string) {
    const src = await this.cv(workspaceId, cvId);
    const v = await this.version(workspaceId, cvId);
    const copy = await this.create(actorId, workspaceId, { title: title ?? `${src.title} (copy)`.slice(0, 100), template: src.template as CvTemplate, content: v.content });
    await this.audit.record({ action: 'cv.duplicated', actorId, workspaceId, target: copy.id, metadata: { from: cvId } });
    return copy;
  }

  async versions(workspaceId: string, cvId: string) {
    await this.cv(workspaceId, cvId);
    return this.prisma.cvVersion.findMany({ where: { cvId, cv: { workspaceId } }, orderBy: { number: 'desc' }, select: versionBrief });
  }

  getVersion(workspaceId: string, cvId: string, number: number) {
    return this.version(workspaceId, cvId, number);
  }

  /** Appends an immutable version. The unique (cvId, number) index makes a concurrent save fail rather than overwrite; we retry once. */
  private async append(actorId: string, workspaceId: string, cvId: string, content: CvContent, meta: { source: Source; jobTitle?: string; note?: string }, retry = true): Promise<{ id: string; number: number }> {
    const last = await this.prisma.cvVersion.findFirst({ where: { cvId }, orderBy: { number: 'desc' }, select: { number: true } });
    try {
      const [v] = await this.prisma.$transaction([
        this.prisma.cvVersion.create({
          data: { cvId, number: (last?.number ?? 0) + 1, content: content as Prisma.InputJsonValue, atsScore: atsScore(content).score, createdById: actorId, ...meta },
        }),
        this.prisma.cv.updateMany({ where: { id: cvId, workspaceId }, data: { updatedAt: new Date() } }),
      ]);
      return v;
    } catch (e) {
      if (retry && (e as { code?: string }).code === 'P2002') return this.append(actorId, workspaceId, cvId, content, meta, false);
      throw e;
    }
  }

  async saveVersion(actorId: string, workspaceId: string, cvId: string, dto: { content: unknown; note?: string; source?: 'AI_TAILORED' | 'RULES_TAILORED'; jobTitle?: string }) {
    await this.cv(workspaceId, cvId);
    let content = parseContent(dto.content);
    let reverted: string[] = [];
    // A tailored save is re-checked against the current version, so the label can't launder edited-in facts.
    if (dto.source) ({ content, reverted } = guardTailored((await this.version(workspaceId, cvId)).content, content));
    const v = await this.append(actorId, workspaceId, cvId, content, { source: dto.source ?? 'MANUAL', jobTitle: dto.jobTitle, note: dto.note });
    await this.audit.record({ action: 'cv.version_saved', actorId, workspaceId, target: cvId, metadata: { number: v.number, source: dto.source ?? 'MANUAL' } });
    return { ...(await this.version(workspaceId, cvId, v.number)), reverted };
  }

  async score(actorId: string, workspaceId: string, cvId: string, jobDescription?: string, number?: number) {
    await this.cv(workspaceId, cvId);
    const v = await this.version(workspaceId, cvId, number);
    const result = atsScore(v.content, jobDescription);
    // Only a JD-free score is stored: it's the version's intrinsic quality, comparable across versions.
    if (!jobDescription?.trim() && v.atsScore !== result.score) {
      await this.prisma.cvVersion.updateMany({ where: { id: v.id, cvId }, data: { atsScore: result.score } });
    }
    await this.audit.record({ action: 'cv.scored', actorId, workspaceId, target: cvId, metadata: { number: v.number, score: result.score, withJob: !!jobDescription?.trim() } });
    return { version: v.number, ...result };
  }

  async tailor(actorId: string, workspaceId: string, cvId: string, dto: { jobDescription: string; jobTitle?: string; preview?: boolean }) {
    await this.cv(workspaceId, cvId);
    const base = await this.version(workspaceId, cvId);
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });

    let source: Source = 'RULES_TAILORED';
    let candidate = rulesTailor(base.content, dto.jobDescription);
    let notes: string[] = ['Reordered skills and bullets so the ones matching this job come first'];
    if (await this.ai.engineForWorkspace(workspaceId, ws.plan)) {
      try {
        const out = await this.ai.structured(aiTailorSchema, TAILOR_SYSTEM, tailorPrompt(base.content, dto.jobDescription, dto.jobTitle), { effort: 'medium', plan: ws.plan, workspaceId });
        candidate = applyAiOutput(base.content, out);
        notes = out.notes.slice(0, 8);
        source = 'AI_TAILORED';
      } catch (e) {
        if (!(e instanceof AiUnavailableError)) throw e;
        this.log.warn(`AI tailoring unavailable, using rules: ${e.message}`);
      }
    }
    const { content, reverted } = guardTailored(base.content, candidate);
    const before = atsScore(base.content, dto.jobDescription).score;
    const ats = atsScore(content, dto.jobDescription);
    const result = { source, baseVersion: base.number, content, notes, reverted, before, after: ats.score, keywords: ats.keywords };

    if (dto.preview) {
      await this.audit.record({ action: 'cv.tailor_previewed', actorId, workspaceId, target: cvId, metadata: { source } });
      return { ...result, version: null };
    }
    const v = await this.append(actorId, workspaceId, cvId, content, { source, jobTitle: dto.jobTitle, note: dto.jobTitle ? `Tailored for ${dto.jobTitle}` : 'Tailored to a job' });
    await this.audit.record({ action: 'cv.tailored', actorId, workspaceId, target: cvId, metadata: { number: v.number, source, reverted: reverted.length } });
    return { ...result, version: v.number };
  }

  async aiStatus(workspaceId: string) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const e = await this.ai.engineForWorkspace(workspaceId, ws.plan);
    return { engine: e?.engine ?? null, label: e?.label ?? null };
  }

  /** "Write with AI": returns suggested text for the editor. Nothing is saved; the user reviews and saves. */
  async write(actorId: string, workspaceId: string, cvId: string, dto: { target: WriteTarget; index?: number; content: unknown }) {
    await this.cv(workspaceId, cvId);
    const c = parseContent(dto.content);
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const engine = (await this.ai.engineForWorkspace(workspaceId, ws.plan))?.engine;
    if (!engine) throw new BadRequestException('No AI model is connected. Add ChatGPT, Claude, Gemini, DeepSeek or a local Qwen model under Settings → AI models.');
    if (dto.target !== 'summary') {
      const list = dto.target === 'experience' ? c.experience : c.projects;
      if (dto.index === undefined || !list[dto.index]) throw new BadRequestException('Pick an entry to rewrite');
      if (!list[dto.index].bullets.some((b) => b.trim())) throw new BadRequestException('Write a few bullets first; AI only improves what you wrote');
    } else if (!cvText(c).trim()) {
      throw new BadRequestException('Fill in some experience or skills first; AI only uses what is in your CV');
    }
    let out;
    try {
      out = await this.ai.structured(aiWriteSchema, WRITE_SYSTEM, writePrompt(c, dto.target, dto.index), { effort: 'low', maxTokens: 2000, plan: ws.plan, workspaceId });
    } catch (e) {
      if (e instanceof AiUnavailableError) throw new HttpException('The AI model did not answer. Try again in a moment.', 503);
      throw e;
    }
    const result = guardWrite(c, dto.target, dto.index, out);
    await this.audit.record({ action: 'cv.ai_written', actorId, workspaceId, target: cvId, metadata: { target: dto.target, engine, kept: result.kept.length } });
    return { ...result, engine };
  }

  /** File → structured CV. AI when the workspace has one (guarded against invented facts), rules otherwise. */
  private async parseFile(workspaceId: string, file: UploadedFile) {
    let text: string, kind: string;
    try { ({ text, kind } = await extractText(file)); } catch (e) {
      if (e instanceof ImportError) throw new BadRequestException(e.message);
      throw e;
    }
    const rules = rulesParse(text);
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    let ai: { content: CvContent; dropped: string[] } | null = null;
    if (await this.ai.engineForWorkspace(workspaceId, ws.plan)) {
      try {
        const out = await this.ai.structured(aiImportSchema, IMPORT_SYSTEM, importPrompt(text), { effort: 'low', maxTokens: 8000, plan: ws.plan, workspaceId });
        ai = importGuard(text, fitSchema(out));
      } catch (e) {
        if (!(e instanceof AiUnavailableError)) throw e;
        this.log.warn(`AI import unavailable, using rules: ${e.message}`);
      }
    }
    const content = better(ai?.content ?? null, rules);
    const engine = ai && content === ai.content ? 'ai' : 'rules';
    return { content, engine, kind, dropped: engine === 'ai' ? ai!.dropped : [] };
  }

  async importNew(actorId: string, workspaceId: string, file: UploadedFile, dto: { title?: string; template?: CvTemplate }) {
    await this.assertCanCreate(workspaceId);
    const p = await this.parseFile(workspaceId, file);
    const title = dto.title || (p.content.basics.name ? `${p.content.basics.name} CV` : file.originalname.replace(/\.[^.]+$/, '')).slice(0, 100) || 'Imported CV';
    const cv = await this.create(actorId, workspaceId, { title, template: dto.template, content: p.content });
    await this.audit.record({ action: 'cv.imported', actorId, workspaceId, target: cv.id, metadata: { kind: p.kind, engine: p.engine, dropped: p.dropped.length, into: 'new' } });
    return { ...cv, import: { engine: p.engine, dropped: p.dropped, kept: [] as string[] } };
  }

  async importInto(actorId: string, workspaceId: string, cvId: string, file: UploadedFile) {
    await this.cv(workspaceId, cvId);
    const p = await this.parseFile(workspaceId, file);
    const prev = await this.version(workspaceId, cvId);
    const { content, kept } = mergeImport(prev.content, p.content);
    const name = file.originalname.replace(/[^\w .()-]/g, '').slice(0, 80) || 'a file';
    const v = await this.append(actorId, workspaceId, cvId, content, { source: 'MANUAL', note: `Updated from ${name}` });
    await this.audit.record({ action: 'cv.imported', actorId, workspaceId, target: cvId, metadata: { kind: p.kind, engine: p.engine, dropped: p.dropped.length, into: v.number } });
    return { ...(await this.version(workspaceId, cvId, v.number)), previous: prev.number, import: { engine: p.engine, dropped: p.dropped, kept } };
  }
}
