import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Plan, Role } from '@careeros/shared';
import { Prisma, type Connection, type MarketTask } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { AiService, AiUnavailableError } from '../ai/ai.service';
import { AiLearningService } from '../ai/learning';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { checkFormat, openSecret, sealSecret, statusFor, toPublic } from '../connections/platforms';
import { cvContentSchema, type CvContent } from '../cv/cv.schema';
import { extractKeywords, matchScore } from '../jobs/match';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  copyProblem, FIVERR_PROFILE_SYSTEM, GIG_LIMITS, GIG_SYSTEM, gigPrompt, guardFiverrProfile, guardGig, guardUpworkProfile, PROFILE_LIMITS, profilePrompt, PROPOSAL_SYSTEM,
  proposalPrompt, templateFiverrProfile, templateGig, templateProposal, templateUpworkProfile, UPWORK_PROFILE_SYSTEM,
} from './copy';
import { BROWSER_DRIVER, type BrowserDriver, type StorageState } from './driver';
import type { BrowserLoginDto, CreateGigDto, CreateProfileDto, CreateProposalDto, DecideDto, RunTaskDto, SearchDto, UpdateTaskDto } from './dto';
import {
  canClaim, checkAction, dayAgo, incomplete, limitError, limitKindOf, marketLimit, MARKET_QUEUE, siteOfKind, type TaskAction, type TaskKind, type TaskStatus,
} from './rules';
import { AmbiguousSubmitError, NeedsUserError, type LoginHelpers, type Site, type UpworkJob } from './sites/common';
import { parseFiverrProfileUrl, parseGigUrl } from './sites/fiverr';
import { postedToDate, upworkJobId, upworkProfileUrl } from './sites/upwork';
import { approvalNeeded, needsUser } from './templates';
import { VerificationService } from './verification.service';

export type MarketJob =
  | { kind: 'login'; workspaceId: string; connectionId: string; actorId: string; mode: 'login' | 'fix'; startUrl?: string }
  | { kind: 'search'; workspaceId: string; connectionId: string; actorId: string; queries: string[]; searchId?: string }
  | { kind: 'task'; workspaceId: string; taskId: string; actorId: string };

const MARKET_PLATFORMS = ['UPWORK', 'FIVERR'] as const;
const LOGIN_TIMEOUT_MS = () => Number(process.env.MARKET_LOGIN_TIMEOUT_MS ?? 5 * 60_000);
const FIX_TIMEOUT_MS = () => Number(process.env.MARKET_FIX_TIMEOUT_MS ?? 10 * 60_000);
const STALE_RUNNING_MS = 20 * 60_000;
const jobOpts = { attempts: 1, removeOnComplete: 200, removeOnFail: 500 } as const;
const userBrief = { select: { id: true, name: true } } as const;
const CoverSchema = z.object({ coverLetter: z.string().min(50).max(4000) });
const GigSchema = z.object({ title: z.string(), description: z.string(), tags: z.array(z.string()) });
const UpworkProfileSchema = z.object({ title: z.string(), overview: z.string(), skills: z.array(z.string()) });
const FiverrProfileSchema = z.object({ description: z.string(), skills: z.array(z.string()) });
const PROFILE_KINDS: readonly TaskKind[] = ['UPWORK_PROFILE_UPDATE', 'FIVERR_PROFILE_UPDATE'];
const OPEN_STATUSES: TaskStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RUNNING', 'NEEDS_USER'];

export const screenshotDir = () => process.env.MARKET_SCREENSHOT_DIR || join(tmpdir(), 'careeros-market-shots');

/** Browser errors can quote URLs (verification links carry tokens): log them without any. */
const logSafe = (e: unknown) => ((e as Error)?.message ?? String(e)).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300);

interface TaskResult { url?: string | null; alreadySubmitted?: boolean; note?: string; screenshot?: string; ambiguous?: boolean }

@Injectable()
export class MarketplaceService implements OnModuleInit {
  private log = new Logger('Marketplace');
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private mail: MailService,
    private ai: AiService,
    private config: ConfigService<Env, true>,
    private verification: VerificationService,
    @Inject(BROWSER_DRIVER) private driver: BrowserDriver,
    @InjectQueue(MARKET_QUEUE) private queue: Queue<MarketJob>,
    private learning: AiLearningService,
  ) {}

  private get key() { return this.config.get('ENCRYPTION_KEY', { infer: true }); }

  async onModuleInit() {
    await this.sweepStale().catch((e: Error) => this.log.warn(`stale sweep failed: ${e.message}`));
  }

  /** A RUNNING task whose worker died is ambiguous: the site may have the submission. Never retried automatically. */
  private async sweepStale(workspaceId?: string) {
    const stale = await this.prisma.marketTask.findMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_RUNNING_MS) }, ...(workspaceId ? { workspaceId } : {}) }, select: { id: true, workspaceId: true, kind: true },
    });
    for (const t of stale) {
      const { count } = await this.prisma.marketTask.updateMany({
        where: { id: t.id, status: 'RUNNING' },
        data: { status: 'NEEDS_USER', error: this.checkSiteMessage(t.kind as TaskKind, 'The browser run stopped unexpectedly.'), result: { ambiguous: true }, finishedAt: new Date() },
      });
      if (count) await this.audit.record({ action: 'marketplace.task_needs_user', workspaceId: t.workspaceId, target: t.id, metadata: { reason: 'stale', ambiguous: true } });
    }
  }

  private checkSiteMessage(kind: TaskKind, lead: string) {
    if (kind === 'UPWORK_PROPOSAL') return `${lead} Check Upwork before retrying: the proposal may already be sent.`;
    if (kind === 'FIVERR_GIG_UPDATE') return `${lead} Check the gig on Fiverr before retrying: some edits may already be saved.`;
    return `${lead} Check your ${siteOfKind(kind) === 'UPWORK' ? 'Upwork' : 'Fiverr'} profile before retrying: some changes may already be saved.`;
  }

  // ---- connections & sessions ----

  private async marketConnection(workspaceId: string, connectionId: string) {
    const c = await this.prisma.connection.findFirst({ where: { id: connectionId, workspaceId } });
    if (!c) throw new NotFoundException('Connection not found');
    if (!(MARKET_PLATFORMS as readonly string[]).includes(c.platform)) throw new BadRequestException('Only Upwork and Fiverr accounts can use the browser');
    return c;
  }

  async connections(workspaceId: string) {
    const rows = await this.prisma.connection.findMany({ where: { workspaceId, platform: { in: [...MARKET_PLATFORMS] } }, orderBy: { createdAt: 'asc' } });
    const sessions = await this.prisma.browserSession.findMany({ where: { workspaceId }, select: { connectionId: true, lastUsedAt: true, updatedAt: true } });
    const byConn = new Map(sessions.map((s) => [s.connectionId, s]));
    const open = await this.openLoginJobs();
    const gmail = await this.prisma.connection.count({ where: { workspaceId, platform: 'GMAIL', authType: 'OAUTH', status: 'CONNECTED' } });
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const since = dayAgo();
    const items = [];
    for (const r of rows) {
      const s = byConn.get(r.id);
      const [proposals, gigs, searches, profiles] = await Promise.all([
        this.startedCount(r.id, 'UPWORK_PROPOSAL', since),
        this.startedCount(r.id, 'FIVERR_GIG_UPDATE', since),
        this.searchCount(r.id, since),
        this.startedCount(r.id, r.platform === 'UPWORK' ? 'UPWORK_PROFILE_UPDATE' : 'FIVERR_PROFILE_UPDATE', since),
      ]);
      const profileUpdates = { used: profiles, limit: marketLimit(ws.plan as Plan, 'profile') };
      items.push({
        ...toPublic(r),
        session: s ? { savedAt: s.updatedAt, lastUsedAt: s.lastUsedAt } : null,
        browserJob: open.get(r.id) ?? null,
        usage: r.platform === 'UPWORK'
          ? { proposals: { used: proposals, limit: marketLimit(ws.plan as Plan, 'proposal') }, searches: { used: searches, limit: marketLimit(ws.plan as Plan, 'search') }, profileUpdates }
          : { gigUpdates: { used: gigs, limit: marketLimit(ws.plan as Plan, 'gig') }, profileUpdates },
      });
    }
    return { items, gmailConnected: gmail > 0, plan: ws.plan };
  }

  private async openLoginJobs() {
    const jobs = await this.queue.getJobs(['waiting', 'active', 'delayed', 'prioritized']);
    const m = new Map<string, { id: string; mode: string }>();
    for (const j of jobs) if (j?.data?.kind === 'login') m.set(j.data.connectionId, { id: j.id!, mode: j.data.mode });
    return m;
  }

  async browserLogin(actorId: string, workspaceId: string, connectionId: string, dto: BrowserLoginDto) {
    const c = await this.marketConnection(workspaceId, connectionId);
    if (c.status === 'DISABLED') throw new BadRequestException('This account is disabled. Enable it on the Profiles page first.');
    if ((await this.openLoginJobs()).has(c.id)) throw new ConflictException('A browser window is already open or queued for this account');
    let startUrl: string | undefined;
    if (dto.taskId) {
      const t = await this.prisma.marketTask.findFirst({ where: { id: dto.taskId, workspaceId, connectionId: c.id } });
      if (!t) throw new NotFoundException('Task not found');
      const p = t.payload as Record<string, unknown>;
      const url = typeof p.jobUrl === 'string' ? p.jobUrl : typeof p.gigUrl === 'string' ? p.gigUrl : typeof p.profileUrl === 'string' ? p.profileUrl : undefined;
      if (url && (c.platform === 'UPWORK' ? upworkJobId(url) || upworkProfileUrl(url) : parseGigUrl(url) || parseFiverrProfileUrl(url))) startUrl = url;
    }
    const mode = dto.mode ?? 'login';
    const job = await this.queue.add('login', { kind: 'login', workspaceId, connectionId: c.id, actorId, mode, startUrl }, jobOpts);
    await this.audit.record({ action: 'marketplace.browser_opened', actorId, workspaceId, target: c.id, metadata: { platform: c.platform, mode } });
    return { jobId: job.id, mode };
  }

  async forgetSession(actorId: string, workspaceId: string, connectionId: string) {
    const c = await this.marketConnection(workspaceId, connectionId);
    await this.prisma.browserSession.deleteMany({ where: { connectionId: c.id, workspaceId } });
    // Back to what the saved password alone supports.
    const status = c.status === 'DISABLED' ? 'DISABLED' : statusFor(c.platform, checkFormat(c.platform, c.username, !!c.secretEnc), !!c.secretEnc);
    await this.prisma.connection.update({ where: { id: c.id }, data: { status } });
    await this.audit.record({ action: 'marketplace.session_forgotten', actorId, workspaceId, target: c.id, metadata: { platform: c.platform } });
  }

  async browserJob(workspaceId: string, jobId: string) {
    const first = await this.queue.getJob(jobId);
    if (!first || first.data.workspaceId !== workspaceId) throw new NotFoundException('Browser job not found');
    const state = await first.getState();
    // Re-read after the state so a job that just finished carries its result/reason.
    const job = (await this.queue.getJob(jobId)) ?? first;
    return { id: job.id, kind: job.data.kind, state, error: state === 'failed' ? job.failedReason ?? null : null, result: state === 'completed' ? job.returnvalue : null };
  }

  private async loadState(connectionId: string): Promise<StorageState | null> {
    const s = await this.prisma.browserSession.findUnique({ where: { connectionId } });
    if (!s) return null;
    try {
      return openSecret(connectionId, s.stateEnc, this.key);
    } catch {
      this.log.warn(`browser session for ${connectionId} could not be opened; ignoring it`);
      return null;
    }
  }

  private async saveState(c: Pick<Connection, 'id' | 'workspaceId'>, state: StorageState) {
    const stateEnc = sealSecret(c.id, state, this.key);
    const now = new Date();
    await this.prisma.browserSession.upsert({
      where: { connectionId: c.id }, create: { workspaceId: c.workspaceId, connectionId: c.id, stateEnc, lastUsedAt: now }, update: { stateEnc, lastUsedAt: now },
    });
  }

  private helpers(c: Connection): LoginHelpers {
    return {
      credentials: () => {
        if (!c.username || !c.secretEnc) return null;
        try {
          return { username: c.username, password: openSecret(c.id, c.secretEnc, this.key) };
        } catch {
          return null;
        }
      },
      waitForCode: (since) => this.verification.waitForCode(c.workspaceId, c.platform as Site, since),
    };
  }

  // ---- Upwork search ----

  private async searchCount(connectionId: string, since: Date) {
    return this.prisma.auditLog.count({ where: { action: 'marketplace.search_started', target: connectionId, createdAt: { gte: since } } });
  }

  async startSearch(actorId: string, workspaceId: string, dto: SearchDto) {
    const c = await this.marketConnection(workspaceId, dto.connectionId);
    if (c.platform !== 'UPWORK') throw new BadRequestException('Project search is only available for Upwork accounts');
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const over = limitError(ws.plan as Plan, 'search', await this.searchCount(c.id, dayAgo()));
    if (over) throw new HttpException(over, 429);
    let queries: string[];
    let searchId: string | undefined;
    if (dto.query) queries = [dto.query];
    else {
      const searches = await this.prisma.savedSearch.findMany({ where: { workspaceId, ...(dto.searchId ? { id: dto.searchId } : {}) }, orderBy: { createdAt: 'asc' } });
      if (dto.searchId && !searches.length) throw new NotFoundException('Saved search not found');
      const preferred = searches.filter((s) => s.sources.includes('UPWORK'));
      const use = (preferred.length ? preferred : searches).filter((s) => s.keywords.length);
      queries = [...new Set(use.map((s) => s.keywords.join(' ').trim()).filter(Boolean))].slice(0, 3);
      if (use.length === 1) searchId = use[0].id;
      if (!queries.length) throw new BadRequestException('Type what to search for, or add keywords to a saved search on the Discover page');
    }
    const job = await this.queue.add('search', { kind: 'search', workspaceId, connectionId: c.id, actorId, queries, searchId }, jobOpts);
    await this.audit.record({ action: 'marketplace.search_started', actorId, workspaceId, target: c.id, metadata: { queries } });
    return { jobId: job.id, queries };
  }

  /** Upserts leads with source UPWORK, deduped on the job id in the URL. Returns counts. */
  async saveUpworkLeads(workspaceId: string, jobs: UpworkJob[], searchId?: string) {
    const cv = await this.latestCv(workspaceId).catch(() => null);
    let created = 0;
    let updated = 0;
    for (const j of jobs) {
      const externalId = upworkJobId(j.url) ?? j.externalId;
      const snippet = [j.budget && `Budget: ${j.budget}`, j.snippet].filter(Boolean).join('\n').slice(0, 4000);
      const score = cv ? matchScore(extractKeywords(`${j.title}\n${j.title}\n${j.snippet}`), cv.content) : null;
      const existing = await this.prisma.jobLead.findUnique({ where: { workspaceId_source_externalId: { workspaceId, source: 'UPWORK', externalId } }, select: { id: true } });
      await this.prisma.jobLead.upsert({
        where: { workspaceId_source_externalId: { workspaceId, source: 'UPWORK', externalId } },
        create: {
          workspaceId, searchId: searchId ?? null, source: 'UPWORK', externalId, url: `https://www.upwork.com/jobs/${externalId}`, title: j.title.slice(0, 200),
          company: 'Upwork client', remote: true, snippet, postedAt: postedToDate(j.posted), score,
        },
        update: { title: j.title.slice(0, 200), snippet, score },
      });
      if (existing) updated++;
      else created++;
    }
    return { found: jobs.length, created, updated };
  }

  async leads(workspaceId: string) {
    const leads = await this.prisma.jobLead.findMany({ where: { workspaceId, source: 'UPWORK', status: { not: 'DISMISSED' } }, orderBy: { foundAt: 'desc' }, take: 100 });
    const tasks = leads.length ? await this.prisma.marketTask.findMany({ where: { workspaceId, leadId: { in: leads.map((l) => l.id) } }, select: { id: true, leadId: true, status: true } }) : [];
    const byLead = new Map(tasks.map((t) => [t.leadId, { id: t.id, status: t.status }]));
    return leads.map((l) => ({ id: l.id, title: l.title, url: l.url, snippet: l.snippet, score: l.score, postedAt: l.postedAt, foundAt: l.foundAt, status: l.status, task: byLead.get(l.id) ?? null }));
  }

  // ---- drafts ----

  private async latestCv(workspaceId: string, cvId?: string): Promise<{ versionId: string; content: CvContent }> {
    const v = await this.prisma.cvVersion.findFirst({
      where: { cv: { workspaceId, ...(cvId ? { id: cvId } : {}) } }, orderBy: [{ cv: { updatedAt: 'desc' } }, { number: 'desc' }], select: { id: true, content: true },
    });
    if (!v) throw new BadRequestException(cvId ? 'CV not found' : 'Create a CV first: proposals and gig copy are written from your CV facts only');
    const parsed = cvContentSchema.safeParse(v.content ?? {});
    return { versionId: v.id, content: parsed.success ? parsed.data : cvContentSchema.parse({}) };
  }

  /** The workspace plan when any AI engine serves it (workspace models first, then server Claude/free model), or null for the offline template. */
  private async aiPlan(workspaceId: string): Promise<Plan | null> {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    return (await this.ai.engineForWorkspace(workspaceId, ws.plan as Plan)) ? (ws.plan as Plan) : null;
  }

  private async pickConnection(workspaceId: string, platform: 'UPWORK' | 'FIVERR', connectionId?: string) {
    if (connectionId) {
      const c = await this.marketConnection(workspaceId, connectionId);
      if (c.platform !== platform) throw new BadRequestException(`Pick a ${platform === 'UPWORK' ? 'Upwork' : 'Fiverr'} account`);
      return c;
    }
    const c = await this.prisma.connection.findFirst({ where: { workspaceId, platform, status: { not: 'DISABLED' } }, orderBy: { createdAt: 'asc' } });
    if (!c) throw new BadRequestException(`Add your ${platform === 'UPWORK' ? 'Upwork' : 'Fiverr'} account on the Profiles page first`);
    return c;
  }

  async draftProposal(actorId: string, workspaceId: string, dto: CreateProposalDto) {
    const lead = await this.prisma.jobLead.findFirst({ where: { id: dto.leadId, workspaceId } });
    if (!lead) throw new NotFoundException('Lead not found');
    const jobUrl = lead.url && upworkJobId(lead.url) ? lead.url : lead.source === 'UPWORK' ? `https://www.upwork.com/jobs/${lead.externalId}` : null;
    if (!jobUrl || !upworkJobId(jobUrl)) throw new BadRequestException('This lead is not an Upwork job');
    const open = await this.prisma.marketTask.findFirst({ where: { workspaceId, leadId: lead.id, status: { notIn: ['CANCELLED', 'FAILED'] } }, select: { id: true } });
    if (open) throw new ConflictException('There is already a proposal for this job');
    const c = await this.pickConnection(workspaceId, 'UPWORK', dto.connectionId);
    const cv = await this.latestCv(workspaceId, dto.cvId);
    const job = { title: lead.title, snippet: lead.snippet };

    let coverLetter = templateProposal(job, cv.content);
    let coverSource = 'TEMPLATE';
    let guardNote: string | null = null;
    const aiPlan = await this.aiPlan(workspaceId);
    if (aiPlan) {
      try {
        const extra = await this.learning.context(workspaceId, 'PROPOSAL');
        const r = await this.ai.structured(CoverSchema, PROPOSAL_SYSTEM, [proposalPrompt(job, cv.content), extra.text].filter(Boolean).join('\n\n'), { effort: 'medium', plan: aiPlan, workspaceId });
        const why = copyProblem(r.coverLetter, cv.content, `${lead.title}\n${lead.snippet}`);
        if (why) guardNote = `AI draft replaced by the template (${why})`;
        else { coverLetter = r.coverLetter.trim(); coverSource = 'AI'; }
      } catch (e) {
        if (!(e instanceof AiUnavailableError)) throw e;
      }
    }
    const payload = { jobUrl, coverLetter, rate: dto.rate ?? null, answers: [] as string[], coverSource, cvVersionId: cv.versionId, guardNote };
    const t = await this.prisma.marketTask.create({
      data: { workspaceId, connectionId: c.id, kind: 'UPWORK_PROPOSAL', title: lead.title.slice(0, 200), payload, leadId: lead.id, createdById: actorId },
    });
    await this.audit.record({ action: 'marketplace.task_created', actorId, workspaceId, target: t.id, metadata: { kind: t.kind, leadId: lead.id, source: coverSource } });
    return this.get(workspaceId, t.id);
  }

  async draftGig(actorId: string, workspaceId: string, dto: CreateGigDto) {
    if (!parseGigUrl(dto.gigUrl)) throw new BadRequestException('Paste the gig link from fiverr.com (fiverr.com/<you>/<gig> or the gig editor link)');
    const c = await this.pickConnection(workspaceId, 'FIVERR', dto.connectionId);
    const cv = await this.latestCv(workspaceId, dto.cvId);
    const focus = dto.currentText ?? '';
    let copy = templateGig(cv.content, focus);
    let source = 'TEMPLATE';
    let reverted: string[] = [];
    const aiPlan = await this.aiPlan(workspaceId);
    if (aiPlan) {
      try {
        const r = await this.ai.structured(GigSchema, GIG_SYSTEM, gigPrompt(cv.content, focus), { effort: 'medium', plan: aiPlan, workspaceId });
        const g = guardGig(r, cv.content, focus);
        copy = g.copy;
        reverted = g.reverted;
        source = 'AI';
      } catch (e) {
        if (!(e instanceof AiUnavailableError)) throw e;
      }
    }
    const payload = { gigUrl: dto.gigUrl, title: copy.title, description: copy.description, tags: copy.tags, price: dto.price ?? null, coverSource: source, cvVersionId: cv.versionId, guardNote: reverted.join('; ') || null };
    const t = await this.prisma.marketTask.create({
      data: { workspaceId, connectionId: c.id, kind: 'FIVERR_GIG_UPDATE', title: `Gig: ${copy.title}`.slice(0, 200), payload, createdById: actorId },
    });
    await this.audit.record({ action: 'marketplace.task_created', actorId, workspaceId, target: t.id, metadata: { kind: t.kind, source } });
    return this.get(workspaceId, t.id);
  }

  // ---- profiles ----

  /** The CV-based profile copy, from the template (no AI, no write): what the web previews before drafting. */
  async profileSuggestion(workspaceId: string, connectionId: string, cvId?: string) {
    const c = await this.marketConnection(workspaceId, connectionId);
    const cv = await this.latestCv(workspaceId, cvId);
    return c.platform === 'UPWORK'
      ? { site: 'UPWORK' as const, connectionId: c.id, cvVersionId: cv.versionId, suggestion: templateUpworkProfile(cv.content), limits: PROFILE_LIMITS }
      : { site: 'FIVERR' as const, connectionId: c.id, cvVersionId: cv.versionId, suggestion: templateFiverrProfile(cv.content), limits: PROFILE_LIMITS };
  }

  async draftProfile(actorId: string, workspaceId: string, dto: CreateProfileDto) {
    const c = await this.marketConnection(workspaceId, dto.connectionId);
    const kind: TaskKind = c.platform === 'UPWORK' ? 'UPWORK_PROFILE_UPDATE' : 'FIVERR_PROFILE_UPDATE';
    let profileUrl: string | null = null;
    if (kind === 'UPWORK_PROFILE_UPDATE') {
      if (dto.profileUrl && !(profileUrl = upworkProfileUrl(dto.profileUrl))) throw new BadRequestException('Paste your own Upwork profile link (upwork.com/freelancers/~…), or leave it empty');
      if (dto.hourlyRate != null && dto.hourlyRate < 3) throw new BadRequestException('Upwork hourly rates start at $3');
    } else {
      const user = parseFiverrProfileUrl(dto.profileUrl);
      if (!user) throw new BadRequestException('Paste your Fiverr profile link (fiverr.com/<your username>)');
      profileUrl = `https://www.fiverr.com/${user}`;
    }
    const open = await this.prisma.marketTask.findFirst({ where: { workspaceId, connectionId: c.id, kind, status: { in: OPEN_STATUSES } }, select: { id: true } });
    if (open) throw new ConflictException('There is already an open profile update for this account. Finish or cancel it first.');
    const cv = await this.latestCv(workspaceId, dto.cvId);
    const aiPlan = await this.aiPlan(workspaceId);
    let source = 'TEMPLATE';
    let reverted: string[] = [];
    let fields: Record<string, unknown>;
    if (kind === 'UPWORK_PROFILE_UPDATE') {
      let copy = templateUpworkProfile(cv.content);
      if (aiPlan) {
        try {
          const g = guardUpworkProfile(await this.ai.structured(UpworkProfileSchema, UPWORK_PROFILE_SYSTEM, profilePrompt(cv.content, 'title, overview, skills'), { effort: 'medium', plan: aiPlan, workspaceId }), cv.content);
          ({ copy, reverted } = g);
          source = 'AI';
        } catch (e) {
          if (!(e instanceof AiUnavailableError)) throw e;
        }
      }
      fields = { title: copy.title || null, overview: copy.overview || null, skills: copy.skills, hourlyRate: dto.hourlyRate ?? null };
    } else {
      let copy = templateFiverrProfile(cv.content);
      if (aiPlan) {
        try {
          const g = guardFiverrProfile(await this.ai.structured(FiverrProfileSchema, FIVERR_PROFILE_SYSTEM, profilePrompt(cv.content, 'description, skills'), { effort: 'medium', plan: aiPlan, workspaceId }), cv.content);
          ({ copy, reverted } = g);
          source = 'AI';
        } catch (e) {
          if (!(e instanceof AiUnavailableError)) throw e;
        }
      }
      fields = { description: copy.description || null, skills: copy.skills };
    }
    const before = dto.current ? Object.fromEntries(Object.entries(dto.current).filter(([, v]) => v != null && v !== '')) : null;
    const payload = { profileUrl, ...fields, before, coverSource: source, cvVersionId: cv.versionId, guardNote: reverted.join('; ') || null };
    const why = incomplete(kind, payload);
    if (why) throw new BadRequestException(`${why}. Your CV has no headline, summary or skills to build a profile from.`);
    const t = await this.prisma.marketTask.create({
      data: { workspaceId, connectionId: c.id, kind, title: this.profileTitle(kind, payload), payload: payload as Prisma.InputJsonValue, createdById: actorId },
    });
    await this.audit.record({ action: 'marketplace.task_created', actorId, workspaceId, target: t.id, metadata: { kind, source } });
    return this.get(workspaceId, t.id);
  }

  private profileTitle(kind: TaskKind, p: Record<string, unknown>) {
    const site = kind === 'UPWORK_PROFILE_UPDATE' ? 'Upwork' : 'Fiverr';
    const what = typeof p.title === 'string' && p.title ? p.title : [p.overview || p.description ? 'about' : '', Array.isArray(p.skills) && p.skills.length ? 'skills' : '', p.hourlyRate != null ? 'rate' : ''].filter(Boolean).join(', ');
    return `${site} profile: ${what || 'update'}`.slice(0, 200);
  }

  // ---- tasks ----

  private present(t: MarketTask & { createdBy?: { id: string; name: string } | null; approvedBy?: { id: string; name: string } | null }, conn?: { id: string; label: string; platform: string } | null) {
    const result = (t.result ?? {}) as TaskResult;
    return {
      id: t.id, kind: t.kind, status: t.status, title: t.title, payload: t.payload, error: t.error, leadId: t.leadId, connectionId: t.connectionId,
      connection: conn ?? null, createdBy: t.createdBy ?? null, approvedBy: t.approvedBy ?? null, approvedAt: t.approvedAt,
      startedAt: t.startedAt, finishedAt: t.finishedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
      result: { url: result.url ?? null, alreadySubmitted: !!result.alreadySubmitted, note: result.note ?? null, ambiguous: !!result.ambiguous, hasScreenshot: !!result.screenshot },
    };
  }

  async list(workspaceId: string) {
    await this.sweepStale(workspaceId).catch(() => undefined);
    const rows = await this.prisma.marketTask.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 100, include: { createdBy: userBrief, approvedBy: userBrief } });
    const conns = await this.prisma.connection.findMany({ where: { workspaceId, id: { in: [...new Set(rows.map((r) => r.connectionId))] } }, select: { id: true, label: true, platform: true } });
    const byId = new Map(conns.map((c) => [c.id, c]));
    return rows.map((r) => this.present(r, byId.get(r.connectionId)));
  }

  async get(workspaceId: string, id: string) {
    const t = await this.prisma.marketTask.findFirst({ where: { id, workspaceId }, include: { createdBy: userBrief, approvedBy: userBrief } });
    if (!t) throw new NotFoundException('Task not found');
    const conn = await this.prisma.connection.findFirst({ where: { id: t.connectionId, workspaceId }, select: { id: true, label: true, platform: true } });
    return this.present(t, conn);
  }

  private async find(workspaceId: string, id: string) {
    const t = await this.prisma.marketTask.findFirst({ where: { id, workspaceId } });
    if (!t) throw new NotFoundException('Task not found');
    return t;
  }

  private facts(t: MarketTask) {
    return { status: t.status as TaskStatus, approved: !!t.approvedById, ambiguous: !!(t.result as TaskResult | null)?.ambiguous };
  }

  private assert(action: TaskAction, t: MarketTask, role: Role, opts?: { checked?: boolean }) {
    const c = checkAction(action, this.facts(t), role, opts);
    if (!c.ok) {
      if (c.code === 403) throw new ForbiddenException(c.message);
      if (c.code === 409) throw new ConflictException(c.message);
      throw new BadRequestException(c.message);
    }
    return c.to;
  }

  /** Conditional on the status we validated, so two concurrent clicks can't both win. */
  private async move(t: MarketTask, data: Prisma.MarketTaskUncheckedUpdateManyInput) {
    const { count } = await this.prisma.marketTask.updateMany({ where: { id: t.id, workspaceId: t.workspaceId, status: t.status, updatedAt: t.updatedAt }, data });
    if (count !== 1) throw new ConflictException('This task changed meanwhile. Reload and try again.');
  }

  async update(actor: { id: string; role: Role }, workspaceId: string, id: string, dto: UpdateTaskDto) {
    const t = await this.find(workspaceId, id);
    this.assert('edit', t, actor.role);
    const p = { ...(t.payload as Record<string, unknown>) };
    const kind = t.kind as TaskKind;
    if (kind === 'UPWORK_PROPOSAL') {
      if (dto.coverLetter !== undefined) Object.assign(p, { coverLetter: dto.coverLetter, coverSource: 'MANUAL' });
      if (dto.rate !== undefined) p.rate = dto.rate;
      if (dto.answers !== undefined) p.answers = dto.answers;
    } else if (kind === 'UPWORK_PROFILE_UPDATE') {
      if (dto.title !== undefined && dto.title.length > PROFILE_LIMITS.upworkTitle) throw new BadRequestException(`The Upwork title can be at most ${PROFILE_LIMITS.upworkTitle} characters`);
      if (dto.profileUrl !== undefined) {
        if (!upworkProfileUrl(dto.profileUrl)) throw new BadRequestException('Paste your own Upwork profile link (upwork.com/freelancers/~…)');
        p.profileUrl = upworkProfileUrl(dto.profileUrl);
      }
      for (const k of ['title', 'overview', 'skills', 'hourlyRate'] as const) if (dto[k] !== undefined) p[k] = dto[k];
      if (dto.title !== undefined || dto.overview !== undefined) p.coverSource = 'MANUAL';
    } else if (kind === 'FIVERR_PROFILE_UPDATE') {
      if (dto.description !== undefined && dto.description.length > PROFILE_LIMITS.fiverrDescription) throw new BadRequestException(`The Fiverr description can be at most ${PROFILE_LIMITS.fiverrDescription} characters`);
      if (dto.profileUrl !== undefined) {
        const user = parseFiverrProfileUrl(dto.profileUrl);
        if (!user) throw new BadRequestException('Paste your Fiverr profile link (fiverr.com/<your username>)');
        p.profileUrl = `https://www.fiverr.com/${user}`;
      }
      if (dto.skills !== undefined) p.skills = dto.skills.slice(0, PROFILE_LIMITS.fiverrSkills);
      if (dto.description !== undefined) Object.assign(p, { description: dto.description, coverSource: 'MANUAL' });
    } else {
      if (dto.title !== undefined && dto.title.length < 15) throw new BadRequestException('The gig title needs at least 15 characters');
      if (dto.description !== undefined && dto.description.length < 120) throw new BadRequestException('The gig description needs at least 120 characters');
      if (dto.title !== undefined && dto.title.length > GIG_LIMITS.title) throw new BadRequestException(`The gig title can be at most ${GIG_LIMITS.title} characters`);
      if (dto.gigUrl !== undefined) {
        if (!parseGigUrl(dto.gigUrl)) throw new BadRequestException('Paste the gig link from fiverr.com');
        p.gigUrl = dto.gigUrl;
      }
      for (const k of ['title', 'description', 'tags', 'price'] as const) if (dto[k] !== undefined) p[k] = dto[k];
      if (dto.title !== undefined || dto.description !== undefined) p.coverSource = 'MANUAL';
    }
    // Any edit invalidates the approval: the approver signed off on the old content.
    await this.move(t, { payload: p as Prisma.InputJsonValue, status: 'DRAFT', approvedById: null, approvedAt: null, error: null, ...this.retitle(kind, p) });
    await this.audit.record({ action: 'marketplace.task_edited', actorId: actor.id, workspaceId, target: id, metadata: { from: t.status, to: 'DRAFT', fields: Object.keys(dto), approvalReset: !!t.approvedById } });
    return this.get(workspaceId, id);
  }

  private retitle(kind: TaskKind, p: Record<string, unknown>): { title?: string } {
    if (kind === 'FIVERR_GIG_UPDATE' && typeof p.title === 'string') return { title: `Gig: ${p.title}`.slice(0, 200) };
    if ((PROFILE_KINDS as readonly string[]).includes(kind)) return { title: this.profileTitle(kind, p) };
    return {};
  }

  async requestApproval(actor: { id: string; role: Role }, workspaceId: string, id: string) {
    const t = await this.find(workspaceId, id);
    this.assert('request', t, actor.role);
    const why = incomplete(t.kind as TaskKind, t.payload as Record<string, unknown>);
    if (why) throw new BadRequestException(why);
    await this.move(t, { status: 'PENDING_APPROVAL' });
    await this.audit.record({ action: 'marketplace.approval_requested', actorId: actor.id, workspaceId, target: id, metadata: { kind: t.kind, from: t.status, to: 'PENDING_APPROVAL' } });
    this.notifyApprovers(t, actor.id).catch((e: Error) => this.log.warn(`approval mail failed: ${e.message}`));
    return this.get(workspaceId, id);
  }

  async decide(actor: { id: string; role: Role }, workspaceId: string, id: string, approve: boolean, dto: DecideDto) {
    const t = await this.find(workspaceId, id);
    const to = this.assert(approve ? 'approve' : 'decline', t, actor.role);
    await this.move(t, approve ? { status: to, approvedById: actor.id, approvedAt: new Date(), error: null } : { status: to, approvedById: null, approvedAt: null, error: dto.note ? `Declined: ${dto.note}` : 'Declined by an approver' });
    if (approve && t.kind === 'UPWORK_PROPOSAL') await this.learnFrom(t);
    await this.audit.record({ action: approve ? 'marketplace.task_approved' : 'marketplace.task_declined', actorId: actor.id, workspaceId, target: id, metadata: { kind: t.kind, from: t.status, to, note: dto.note ?? null } });
    return this.get(workspaceId, id);
  }

  private async learnFrom(t: MarketTask) {
    const p = t.payload as { coverLetter?: string; cvVersionId?: string };
    if (!p.coverLetter) return;
    const lead = t.leadId ? await this.prisma.jobLead.findFirst({ where: { id: t.leadId, workspaceId: t.workspaceId }, select: { title: true, snippet: true } }) : null;
    const v = p.cvVersionId ? await this.prisma.cvVersion.findFirst({ where: { id: p.cvVersionId, cv: { workspaceId: t.workspaceId } }, select: { content: true } }) : null;
    const cv = v ? cvContentSchema.safeParse(v.content ?? {}) : null;
    await this.learning.remember({
      workspaceId: t.workspaceId, kind: 'PROPOSAL', refId: t.id, context: t.title, output: p.coverLetter,
      prompt: lead && cv?.success ? proposalPrompt(lead, cv.data) : undefined, names: cv?.success && cv.data.basics.name ? [cv.data.basics.name] : [],
    });
  }

  async cancel(actor: { id: string; role: Role }, workspaceId: string, id: string) {
    const t = await this.find(workspaceId, id);
    this.assert('cancel', t, actor.role);
    await this.move(t, { status: 'CANCELLED', finishedAt: new Date() });
    await this.audit.record({ action: 'marketplace.task_cancelled', actorId: actor.id, workspaceId, target: id, metadata: { from: t.status, to: 'CANCELLED' } });
    return this.get(workspaceId, id);
  }

  private startedCount(connectionId: string, kind: TaskKind, since: Date, exceptId?: string) {
    return this.prisma.marketTask.count({ where: { connectionId, kind, startedAt: { gte: since }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  }

  private async limitFor(t: MarketTask) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: t.workspaceId }, select: { plan: true } });
    return limitError(ws.plan as Plan, limitKindOf(t.kind as TaskKind), await this.startedCount(t.connectionId, t.kind as TaskKind, dayAgo(), t.id));
  }

  async run(actor: { id: string; role: Role }, workspaceId: string, id: string, dto: RunTaskDto) {
    const t = await this.find(workspaceId, id);
    this.assert('run', t, actor.role, { checked: dto.checked });
    const over = await this.limitFor(t);
    if (over) throw new HttpException(over, 429);
    if (t.status !== 'APPROVED') {
      // Retrying a NEEDS_USER/FAILED task: back to APPROVED (approval still stands, content unchanged), ambiguity cleared after the user's check.
      await this.move(t, { status: 'APPROVED', error: null, result: Prisma.DbNull });
    }
    const job = await this.queue.add('task', { kind: 'task', workspaceId, taskId: id, actorId: actor.id }, jobOpts);
    await this.audit.record({ action: 'marketplace.task_queued', actorId: actor.id, workspaceId, target: id, metadata: { kind: t.kind, from: t.status, checkedSite: !!dto.checked } });
    return { ...(await this.get(workspaceId, id)), jobId: job.id };
  }

  async screenshot(workspaceId: string, id: string): Promise<Buffer> {
    const t = await this.find(workspaceId, id);
    const name = (t.result as TaskResult | null)?.screenshot;
    if (!name || basename(name) !== name) throw new NotFoundException('No screenshot for this task');
    return readFile(join(screenshotDir(), name)).catch(() => { throw new NotFoundException('The screenshot is no longer available'); });
  }

  // ---- worker ----

  async process(job: Job<MarketJob>) {
    const d = job.data;
    if (d.kind === 'login') return this.runLogin(d);
    if (d.kind === 'search') return this.runSearch(d);
    if (d.kind === 'task') return this.execute(d.taskId, d.actorId);
    return null;
  }

  private async runLogin(d: Extract<MarketJob, { kind: 'login' }>) {
    const c = await this.marketConnection(d.workspaceId, d.connectionId);
    const existing = await this.loadState(c.id);
    try {
      const state = await this.driver.interactive(c.platform as Site, {
        storageState: existing, mode: d.mode, startUrl: d.startUrl, timeoutMs: d.mode === 'fix' ? FIX_TIMEOUT_MS() : LOGIN_TIMEOUT_MS(),
      });
      await this.saveState(c, state);
      await this.prisma.connection.updateMany({ where: { id: c.id, workspaceId: c.workspaceId, status: { not: 'DISABLED' } }, data: { status: 'CONNECTED', lastCheckedAt: new Date() } });
      await this.audit.record({ action: 'marketplace.session_saved', actorId: d.actorId, workspaceId: d.workspaceId, target: c.id, metadata: { platform: c.platform, mode: d.mode } });
      return { saved: true };
    } catch (e) {
      const message = e instanceof NeedsUserError ? e.message : 'The browser window could not be opened. Is Google Chrome installed?';
      if (!(e instanceof NeedsUserError)) this.log.warn(`browser login failed: ${logSafe(e)}`);
      if (!existing && c.status !== 'DISABLED') await this.prisma.connection.update({ where: { id: c.id }, data: { status: 'NEEDS_ATTENTION' } });
      await this.audit.record({ action: 'marketplace.login_failed', actorId: d.actorId, workspaceId: d.workspaceId, target: c.id, metadata: { platform: c.platform, message } });
      throw new Error(message);
    }
  }

  private async runSearch(d: Extract<MarketJob, { kind: 'search' }>) {
    const c = await this.marketConnection(d.workspaceId, d.connectionId);
    let state = await this.loadState(c.id);
    const jobs: UpworkJob[] = [];
    try {
      for (const q of d.queries) {
        const r = await this.driver.searchUpwork(state, q, this.helpers(c));
        state = r.storageState;
        await this.saveState(c, state);
        jobs.push(...r.value);
      }
    } catch (e) {
      const message = e instanceof NeedsUserError ? e.message : 'The Upwork search failed. Try again later.';
      if (!(e instanceof NeedsUserError)) this.log.warn(`upwork search failed: ${logSafe(e)}`);
      else await this.prisma.connection.updateMany({ where: { id: c.id, status: 'CONNECTED' }, data: { status: 'NEEDS_ATTENTION' } });
      if (jobs.length) await this.saveUpworkLeads(d.workspaceId, jobs, d.searchId);
      await this.audit.record({ action: 'marketplace.search_failed', actorId: d.actorId, workspaceId: d.workspaceId, target: c.id, metadata: { message } });
      throw new Error(message);
    }
    const r = await this.saveUpworkLeads(d.workspaceId, jobs, d.searchId);
    await this.audit.record({ action: 'marketplace.search_finished', actorId: d.actorId, workspaceId: d.workspaceId, target: c.id, metadata: { ...r, queries: d.queries } });
    return r;
  }

  /**
   * One approved task, one submit. Refuses anything not APPROVED (with approval intact), re-checks the daily limit,
   * claims RUNNING atomically, then drives the browser. Failures before Submit are NEEDS_USER; anything uncertain after
   * Submit is NEEDS_USER + ambiguous, and nothing is ever retried automatically (BullMQ attempts: 1).
   */
  async execute(taskId: string, actorId: string): Promise<TaskStatus | 'REFUSED'> {
    const t = await this.prisma.marketTask.findUnique({ where: { id: taskId } });
    if (!t || !canClaim(this.facts(t)) || t.status !== 'APPROVED') return 'REFUSED';
    const over = await this.limitFor(t);
    if (over) {
      await this.prisma.marketTask.updateMany({ where: { id: t.id, status: 'APPROVED' }, data: { error: over } });
      await this.audit.record({ action: 'marketplace.task_deferred', actorId, workspaceId: t.workspaceId, target: t.id, metadata: { reason: 'daily_limit' } });
      return 'REFUSED';
    }
    const claimed = await this.prisma.marketTask.updateMany({
      where: { id: t.id, status: 'APPROVED', approvedById: { not: null }, updatedAt: t.updatedAt }, data: { status: 'RUNNING', startedAt: new Date(), error: null, result: Prisma.DbNull },
    });
    if (!claimed.count) return 'REFUSED';
    await this.audit.record({ action: 'marketplace.task_started', actorId, workspaceId: t.workspaceId, target: t.id, metadata: { kind: t.kind, from: 'APPROVED', to: 'RUNNING' } });

    const c = await this.prisma.connection.findFirst({ where: { id: t.connectionId, workspaceId: t.workspaceId } });
    if (!c || c.status === 'DISABLED') return this.finish(t, actorId, 'FAILED', { error: !c ? 'The account for this task was removed' : 'The account for this task is disabled' });

    const p = t.payload as Record<string, unknown>;
    try {
      const state = await this.loadState(c.id);
      const h = this.helpers(c);
      const str = (k: string) => (typeof p[k] === 'string' && p[k] ? (p[k] as string) : null);
      const arr = (k: string) => (Array.isArray(p[k]) ? (p[k] as string[]) : null);
      const num = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : null);
      const kind = t.kind as TaskKind;
      const r = kind === 'UPWORK_PROPOSAL'
        ? await this.driver.submitProposal(state, { jobUrl: String(p.jobUrl), coverLetter: String(p.coverLetter), rate: num('rate'), answers: arr('answers') ?? [] }, h)
        : kind === 'FIVERR_GIG_UPDATE'
          ? await this.driver.updateGig(state, { gigUrl: String(p.gigUrl), title: str('title'), description: str('description'), tags: arr('tags'), price: num('price') }, h)
          : kind === 'UPWORK_PROFILE_UPDATE'
            ? await this.driver.updateProfile(state, { site: 'UPWORK', payload: { profileUrl: str('profileUrl'), title: str('title'), overview: str('overview'), skills: arr('skills'), hourlyRate: num('hourlyRate') } }, h)
            : await this.driver.updateProfile(state, { site: 'FIVERR', payload: { profileUrl: String(p.profileUrl), description: str('description'), skills: arr('skills') } }, h);
      await this.saveState(c, r.storageState);
      if (t.leadId && t.kind === 'UPWORK_PROPOSAL') await this.prisma.jobLead.updateMany({ where: { id: t.leadId, workspaceId: t.workspaceId }, data: { status: 'SAVED' } });
      return this.finish(t, actorId, 'DONE', { result: { url: r.value.url, alreadySubmitted: !!r.value.alreadySubmitted, note: r.value.note } });
    } catch (e) {
      const ambiguous = e instanceof AmbiguousSubmitError || !(e instanceof NeedsUserError);
      if (!(e instanceof NeedsUserError)) this.log.warn(`task ${t.id} crashed: ${logSafe(e)}`);
      const screenshot = e instanceof NeedsUserError && e.screenshot ? await this.saveShot(t.id, e.screenshot) : undefined;
      const message = e instanceof AmbiguousSubmitError ? e.message
        : e instanceof NeedsUserError ? e.message
        : this.checkSiteMessage(t.kind as TaskKind, 'The browser run failed unexpectedly.');
      if (e instanceof NeedsUserError && !ambiguous && /session expired|sign-in|rejected the saved/i.test(message)) {
        await this.prisma.connection.updateMany({ where: { id: c.id, status: 'CONNECTED' }, data: { status: 'NEEDS_ATTENTION' } });
      }
      return this.finish(t, actorId, 'NEEDS_USER', { error: message, result: { screenshot, ambiguous } });
    }
  }

  private async saveShot(taskId: string, png: Buffer) {
    try {
      await mkdir(screenshotDir(), { recursive: true, mode: 0o700 });
      const name = `${taskId}-${Date.now()}.png`;
      await writeFile(join(screenshotDir(), name), png, { mode: 0o600 });
      return name;
    } catch (e) {
      this.log.warn(`could not save a screenshot: ${(e as Error).message}`);
      return undefined;
    }
  }

  private async finish(t: MarketTask, actorId: string, to: 'DONE' | 'FAILED' | 'NEEDS_USER', o: { error?: string; result?: TaskResult }) {
    await this.prisma.marketTask.updateMany({
      where: { id: t.id, status: 'RUNNING' }, data: { status: to, error: o.error ?? null, result: (o.result ?? {}) as Prisma.InputJsonValue, finishedAt: new Date() },
    });
    const action = to === 'DONE' ? 'marketplace.task_done' : to === 'FAILED' ? 'marketplace.task_failed' : 'marketplace.task_needs_user';
    await this.audit.record({ action, actorId, workspaceId: t.workspaceId, target: t.id, metadata: { kind: t.kind, from: 'RUNNING', to, ambiguous: !!o.result?.ambiguous, url: o.result?.url ?? null } });
    if (to === 'NEEDS_USER') this.notifyNeedsUser(t, o.error ?? '').catch((e: Error) => this.log.warn(`needs-user mail failed: ${e.message}`));
    return to;
  }

  // ---- email ----

  private pageUrl(workspaceId: string) {
    return `${this.config.get('APP_URL', { infer: true })}/w/${workspaceId}/marketplace`;
  }

  private async notifyApprovers(t: MarketTask, actorId: string) {
    const [members, ws, by] = await Promise.all([
      this.prisma.membership.findMany({ where: { workspaceId: t.workspaceId, role: { in: ['OWNER', 'ADMIN'] }, userId: { not: actorId } }, select: { user: { select: { email: true } } } }),
      this.prisma.workspace.findUniqueOrThrow({ where: { id: t.workspaceId }, select: { name: true } }),
      this.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }),
    ]);
    const mail = approvalNeeded({ workspace: ws.name, kind: t.kind, title: t.title, by: by?.name ?? 'A teammate', url: this.pageUrl(t.workspaceId) });
    for (const m of members) await this.mail.send(m.user.email, mail);
  }

  private async notifyNeedsUser(t: MarketTask, message: string) {
    const [members, ws] = await Promise.all([
      this.prisma.membership.findMany({ where: { workspaceId: t.workspaceId, OR: [{ role: { in: ['OWNER', 'ADMIN'] } }, { userId: t.createdById }] }, select: { user: { select: { email: true } } } }),
      this.prisma.workspace.findUniqueOrThrow({ where: { id: t.workspaceId }, select: { name: true } }),
    ]);
    const mail = needsUser({ workspace: ws.name, kind: t.kind, title: t.title, message, url: this.pageUrl(t.workspaceId) });
    for (const email of new Set(members.map((m) => m.user.email))) await this.mail.send(email, mail);
  }
}
