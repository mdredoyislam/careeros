import { BadRequestException, ConflictException, HttpException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PLAN_LIMITS, withinLimit, type Plan } from '@careeros/shared';
import { Prisma, type DiscoverySource, type LeadStatus, type SavedSearch } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { extractKeywords, matchScore, type CvContent } from '../jobs/match';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateSearchDto, UpdateSearchDto } from './dto';
import { DiscoveryHttp } from './http';
import {
  ArbeitnowAdapter, AshbyAdapter, BdjobsAdapter, GreenhouseAdapter, HimalayasAdapter, JobicyAdapter, LeverAdapter, RemoteOkAdapter, RemotiveAdapter, RssAdapter, WorkableAdapter,
} from './sources/adapters';
import { SocialSearchAdapter } from './sources/social';
import { errorMessage, isBoardAdapter, matchesKeywords, type SourceRun } from './sources/common';
import { EMAIL_ALERTS_SOURCE, GMAIL_ALERTS_SOURCE, SOCIAL_SEARCH, type RawLead, type SearchQuery, type SourceAdapter } from './sources/types';

export const RUN_TIMEOUT_MS = 25_000;
export const DEFAULT_MIN_INTERVAL_MS = 60_000;
export const LEADS_PAGE = 30;

export interface RunSummary {
  found: number;
  created: number;
  updated: number;
  errors: { source: DiscoverySource; message: string }[];
  /** Leads from this run that are not dismissed, best score first. */
  leads: { id: string; score: number | null }[];
}

export interface LeadFilter { status?: LeadStatus; searchId?: string; source?: DiscoverySource; minScore?: number; cursor?: string }

const searchSelect = {
  id: true, name: true, keywords: true, location: true, remoteOnly: true, sources: true, boards: true, cvId: true, minScore: true,
  schedule: true, autoDraft: true, maxDrafts: true, autoRequestApproval: true, autoSubmit: true, autoTailor: true, lastRunAt: true, createdAt: true, updatedAt: true, _count: { select: { leads: true } },
} as const;

const leadSelect = {
  id: true, searchId: true, source: true, externalId: true, url: true, title: true, company: true, location: true, remote: true,
  snippet: true, postedAt: true, applyEmail: true, score: true, status: true, jobId: true, foundAt: true, search: { select: { id: true, name: true } },
} as const;

const ANYWHERE = /\b(anywhere|worldwide|global)\b/i;

/** Location filter: substring match; remote roles open to anyone also pass, since they're workable from that location. */
export function matchesLocation(l: Pick<RawLead, 'location' | 'remote'>, location: string): boolean {
  const want = location.trim().toLowerCase();
  if (!want) return true;
  if (l.location?.toLowerCase().includes(want)) return true;
  return l.remote && (!l.location || ANYWHERE.test(l.location));
}

@Injectable()
export class DiscoveryService {
  private log = new Logger('Discovery');
  private adapters: Partial<Record<DiscoverySource, SourceAdapter>>;

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private jobs: JobsService,
    http: DiscoveryHttp,
    @Optional() @Inject(GMAIL_ALERTS_SOURCE) gmail?: SourceAdapter,
    @Optional() @Inject(EMAIL_ALERTS_SOURCE) email?: SourceAdapter,
    @Optional() @Inject(SOCIAL_SEARCH) social?: (source: 'LINKEDIN' | 'FACEBOOK' | 'X') => SourceAdapter,
  ) {
    const site = social ?? ((s: 'LINKEDIN' | 'FACEBOOK' | 'X') => new SocialSearchAdapter(s));
    this.adapters = {
      REMOTIVE: new RemotiveAdapter(http), ARBEITNOW: new ArbeitnowAdapter(http), GREENHOUSE: new GreenhouseAdapter(http),
      LEVER: new LeverAdapter(http), RSS: new RssAdapter(http), ASHBY: new AshbyAdapter(http), WORKABLE: new WorkableAdapter(http),
      JOBICY: new JobicyAdapter(http), HIMALAYAS: new HimalayasAdapter(http), REMOTEOK: new RemoteOkAdapter(http), BDJOBS: new BdjobsAdapter(http),
      LINKEDIN: site('LINKEDIN'), FACEBOOK: site('FACEBOOK'), X: site('X'),
      ...(gmail ? { GMAIL_ALERTS: gmail } : {}), ...(email ? { EMAIL_ALERTS: email } : {}),
    };
  }

  // ---- saved searches ----

  listSearches(workspaceId: string) {
    return this.prisma.savedSearch.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, select: searchSelect });
  }

  async getSearch(workspaceId: string, id: string) {
    const s = await this.prisma.savedSearch.findFirst({ where: { id, workspaceId }, select: searchSelect });
    if (!s) throw new NotFoundException('Saved search not found');
    return s;
  }

  async createSearch(actorId: string, workspaceId: string, dto: CreateSearchDto) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const count = await this.prisma.savedSearch.count({ where: { workspaceId } });
    if (!withinLimit(ws.plan as Plan, 'savedSearches', count)) {
      const n = PLAN_LIMITS[ws.plan as Plan].savedSearches;
      throw new HttpException(`Your plan includes ${n} saved search${n === 1 ? '' : 'es'}. Upgrade to Pro for more.`, 402);
    }
    if (dto.cvId) await this.assertCv(workspaceId, dto.cvId);
    const s = await this.prisma.savedSearch.create({
      data: {
        workspaceId, createdById: actorId, name: dto.name || dto.keywords.join(', ').slice(0, 100), keywords: dto.keywords,
        location: dto.location ?? null, remoteOnly: dto.remoteOnly ?? false, sources: dto.sources, boards: dto.boards ?? [], cvId: dto.cvId ?? null,
        minScore: dto.minScore ?? 60, schedule: dto.schedule ?? 'OFF', autoDraft: dto.autoDraft ?? false, maxDrafts: dto.maxDrafts ?? 3,
        autoRequestApproval: dto.autoRequestApproval ?? false, autoSubmit: dto.autoSubmit ?? false, autoTailor: dto.autoTailor ?? false,
      },
      select: searchSelect,
    });
    await this.audit.record({ action: 'search.created', actorId, workspaceId, target: s.name, metadata: { searchId: s.id, sources: s.sources } });
    return s;
  }

  async updateSearch(actorId: string, workspaceId: string, id: string, dto: UpdateSearchDto) {
    const s = await this.getSearch(workspaceId, id);
    if (dto.cvId) await this.assertCv(workspaceId, dto.cvId);
    const updated = await this.prisma.savedSearch.update({ where: { id: s.id }, data: dto, select: searchSelect });
    await this.audit.record({ action: 'search.updated', actorId, workspaceId, target: updated.name, metadata: { searchId: s.id, fields: Object.keys(dto) } });
    return updated;
  }

  async deleteSearch(actorId: string, workspaceId: string, id: string) {
    const s = await this.getSearch(workspaceId, id);
    await this.prisma.savedSearch.delete({ where: { id: s.id } }); // leads stay, unlinked (onDelete: SetNull)
    await this.audit.record({ action: 'search.deleted', actorId, workspaceId, target: s.name, metadata: { searchId: s.id } });
  }

  // ---- running ----

  /** The "Run now" button: throttled per search so a held-down button can't hammer free public APIs. */
  async runNow(actorId: string, workspaceId: string, id: string): Promise<RunSummary> {
    const s = await this.getSearch(workspaceId, id);
    const minInterval = Number(process.env.DISCOVERY_MIN_INTERVAL_MS ?? DEFAULT_MIN_INTERVAL_MS);
    const since = s.lastRunAt ? Date.now() - s.lastRunAt.getTime() : Infinity;
    if (since < minInterval) throw new HttpException(`This search just ran. Try again in ${Math.ceil((minInterval - since) / 1000)}s.`, 429);
    return this.runSearch(workspaceId, id, { actorId });
  }

  /**
   * Fetches every source of a saved search, filters, scores against the search's CV and upserts JobLeads.
   * Never throws for a failing source: those come back in `errors`. Unthrottled: callers (scheduler) own pacing.
   */
  async runSearch(workspaceId: string, searchId: string, opts: { actorId?: string | null; timeoutMs?: number } = {}): Promise<RunSummary> {
    const search = await this.prisma.savedSearch.findFirst({ where: { id: searchId, workspaceId } });
    if (!search) throw new NotFoundException('Saved search not found');
    // Stamp first: a run that dies mid-way still counts for throttling.
    await this.prisma.savedSearch.update({ where: { id: search.id }, data: { lastRunAt: new Date() } });

    const { raw, errors } = await this.fetchAll(search, opts.timeoutMs ?? RUN_TIMEOUT_MS);
    const seen = new Set<string>();
    const kept = raw.filter((l) => {
      const key = `${l.source}\n${l.externalId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return matchesKeywords(l, search.keywords) && (!search.remoteOnly || l.remote) && (!search.location || matchesLocation(l, search.location));
    });

    const cv = await this.latestCv(workspaceId, search.cvId);
    let created = 0, updated = 0;
    const leads: RunSummary['leads'] = [];
    for (const l of kept) {
      const score = cv ? matchScore(extractKeywords(`${l.title}\n${l.snippet}`), cv) : null;
      const r = await this.upsertLead(workspaceId, search.id, l, score);
      if (r.created) created++; else updated++;
      if (r.status !== 'DISMISSED') leads.push({ id: r.id, score });
    }
    leads.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));

    const summary = { found: kept.length, created, updated, errors, leads };
    await this.audit.record({
      action: 'search.run', actorId: opts.actorId ?? null, workspaceId, target: search.name,
      metadata: { searchId: search.id, found: kept.length, created, updated, errors: errors.map((e) => e.source) },
    });
    return summary;
  }

  private async fetchAll(search: SavedSearch, timeoutMs: number): Promise<{ raw: RawLead[]; errors: RunSummary['errors'] }> {
    const q: SearchQuery = { keywords: search.keywords, location: search.location, remoteOnly: search.remoteOnly, boards: search.boards };
    // Gmail alerts read through the workspace's signed-in Google account (newest wins when there are several).
    const gmail = search.sources.includes('GMAIL_ALERTS')
      ? await this.prisma.connection.findFirst({ where: { workspaceId: search.workspaceId, platform: 'GMAIL', authType: 'OAUTH', status: 'CONNECTED' }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
      : null;
    const mailbox = search.sources.includes('EMAIL_ALERTS')
      ? await this.prisma.connection.findFirst({ where: { workspaceId: search.workspaceId, platform: 'EMAIL', status: 'CONNECTED' }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
      : null;
    const ctx = { workspaceId: search.workspaceId, connectionId: gmail?.id, mailboxId: mailbox?.id };
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'timeout'>((r) => (timer = setTimeout(() => r('timeout'), timeoutMs)));
    try {
      const results = await Promise.all(search.sources.map(async (source): Promise<{ source: DiscoverySource; run: SourceRun | 'timeout' | Error }> => {
        const a = this.adapters[source];
        if (!a) return { source, run: new Error(source === 'EMAIL_ALERTS' ? 'Connect your email on the Profiles page to scan job alerts' : 'Connect a Google account to scan Gmail job alerts') };
        const work: Promise<SourceRun> = isBoardAdapter(a) ? a.run(q, ctx) : a.fetch(q, ctx).then((leads) => ({ leads, errors: [] }));
        try {
          return { source, run: await Promise.race([work, deadline]) };
        } catch (e) {
          return { source, run: e as Error };
        }
      }));
      const raw: RawLead[] = [];
      const errors: RunSummary['errors'] = [];
      for (const { source, run } of results) {
        if (run === 'timeout') errors.push({ source, message: 'The source took too long to respond' });
        else if (run instanceof Error) {
          const own = (source === 'GMAIL_ALERTS' || source === 'EMAIL_ALERTS') && (!this.adapters[source] || run.name === 'MailboxError');
          if (!own) this.log.warn(`${source} failed: ${run.message}`);
          errors.push({ source, message: own ? run.message : errorMessage(run) });
        } else {
          raw.push(...run.leads.filter((l) => l.source === source)); // an adapter can't write into another source's namespace
          errors.push(...run.errors.map((e) => ({ source, message: `${e.board}: ${e.message}` })));
        }
      }
      return { raw, errors };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Insert, or refresh score/snippet only. Status is never touched, so a dismissed lead stays dismissed. */
  private async upsertLead(workspaceId: string, searchId: string, l: RawLead, score: number | null) {
    const where = { workspaceId_source_externalId: { workspaceId, source: l.source, externalId: l.externalId } };
    const existing = await this.prisma.jobLead.findUnique({ where, select: { id: true } });
    if (!existing) {
      try {
        const row = await this.prisma.jobLead.create({
          data: { workspaceId, searchId, source: l.source, externalId: l.externalId, url: l.url, title: l.title, company: l.company, location: l.location, remote: l.remote, snippet: l.snippet, postedAt: l.postedAt, applyEmail: l.applyEmail ?? null, score },
          select: { id: true, status: true },
        });
        return { ...row, created: true };
      } catch (e) {
        // Two runs racing on the same lead: the loser becomes an update.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    const row = await this.prisma.jobLead.update({ where, data: { score, snippet: l.snippet, ...(l.applyEmail ? { applyEmail: l.applyEmail } : {}) }, select: { id: true, status: true } });
    return { ...row, created: false };
  }

  // ---- leads ----

  async listLeads(workspaceId: string, f: LeadFilter) {
    if (f.cursor && !(await this.prisma.jobLead.findFirst({ where: { id: f.cursor, workspaceId }, select: { id: true } }))) {
      throw new BadRequestException('Invalid cursor');
    }
    const rows = await this.prisma.jobLead.findMany({
      where: {
        workspaceId,
        // Default feed hides dismissed leads; ask for status=DISMISSED to see them.
        status: f.status ?? { not: 'DISMISSED' },
        ...(f.searchId ? { searchId: f.searchId } : {}),
        ...(f.source ? { source: f.source } : {}),
        ...(f.minScore != null ? { score: { gte: f.minScore } } : {}),
      },
      orderBy: [{ score: { sort: 'desc', nulls: 'last' } }, { foundAt: 'desc' }, { id: 'desc' }],
      take: LEADS_PAGE + 1,
      ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
      select: leadSelect,
    });
    const more = rows.length > LEADS_PAGE;
    const items = more ? rows.slice(0, LEADS_PAGE) : rows;
    return { items, nextCursor: more ? items.at(-1)!.id : null };
  }

  async getLead(workspaceId: string, id: string) {
    const l = await this.prisma.jobLead.findFirst({ where: { id, workspaceId }, select: leadSelect });
    if (!l) throw new NotFoundException('Lead not found');
    return l;
  }

  async setLeadStatus(actorId: string, workspaceId: string, id: string, status: 'SAVED' | 'DISMISSED') {
    const l = await this.getLead(workspaceId, id);
    if (l.status === 'IMPORTED') throw new ConflictException('This lead is already in your applications');
    const updated = await this.prisma.jobLead.update({ where: { id: l.id }, data: { status }, select: leadSelect });
    await this.audit.record({ action: status === 'SAVED' ? 'lead.saved' : 'lead.dismissed', actorId, workspaceId, target: `${l.title} at ${l.company}`, metadata: { leadId: l.id } });
    return updated;
  }

  async importLead(actorId: string, workspaceId: string, id: string) {
    const l = await this.getLead(workspaceId, id);
    // Claim the lead first so two concurrent imports can't both create a job.
    const claim = await this.prisma.jobLead.updateMany({ where: { id: l.id, workspaceId, jobId: null, status: { not: 'IMPORTED' } }, data: { status: 'IMPORTED' } });
    if (claim.count !== 1) throw new ConflictException('This lead is already in your applications');
    let job: Awaited<ReturnType<JobsService['createJob']>>;
    try {
      const description = l.snippet.length >= 20 ? l.snippet : `${l.title} at ${l.company}.${l.url ? ` Posting: ${l.url}` : ''}\n${l.snippet}`.trim();
      job = await this.jobs.createJob(actorId, workspaceId, {
        title: l.title.slice(0, 200), company: l.company.slice(0, 200), description: description.slice(0, 50_000),
        url: l.url ?? undefined, location: l.location ?? undefined, remote: l.remote, applyEmail: l.applyEmail ?? undefined,
      }, 'DISCOVERY');
    } catch (e) {
      await this.prisma.jobLead.update({ where: { id: l.id }, data: { status: l.status } });
      throw e;
    }
    await this.prisma.jobLead.update({ where: { id: l.id }, data: { jobId: job.id } });
    await this.audit.record({ action: 'lead.imported', actorId, workspaceId, target: `${l.title} at ${l.company}`, metadata: { leadId: l.id, jobId: job.id, source: l.source } });
    return job;
  }

  // ---- helpers ----

  private async assertCv(workspaceId: string, cvId: string) {
    if (!(await this.prisma.cv.findFirst({ where: { id: cvId, workspaceId }, select: { id: true } }))) throw new NotFoundException('CV not found');
  }

  /** Latest version of the search's CV, read through the workspace so a stale id can't reach another tenant. */
  private async latestCv(workspaceId: string, cvId: string | null): Promise<CvContent | null> {
    if (!cvId) return null;
    const v = await this.prisma.cvVersion.findFirst({ where: { cv: { id: cvId, workspaceId } }, orderBy: { number: 'desc' }, select: { content: true } });
    return v ? ((v.content ?? {}) as CvContent) : null;
  }
}
