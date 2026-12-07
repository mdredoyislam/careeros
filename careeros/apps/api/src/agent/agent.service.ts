import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLAN_LIMITS, withinLimit, type Plan, type Role } from '@careeros/shared';
import { Prisma, type AgentRun, type SavedSearch } from '@prisma/client';
import type { Queue } from 'bullmq';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { CvService } from '../cv/cv.service';
import { JobsService } from '../jobs/jobs.service';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  AGENT_QUEUE, DISCOVERY_RUNNER, doneKinds, isDue, monthStartUtc, needsTailor, resolveActor, scheduledJobId, shortlist, TAILOR_MARGIN,
  type AgentJob, type DiscoveryRunner, type StepKind,
} from './steps';
import { runSummary } from './templates';

const ACTIVE = ['QUEUED', 'RUNNING'] as const;
const TICK_EVERY_MS = 15 * 60_000;
const jobOpts = { attempts: 2, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: 500, removeOnFail: 1000 } as const;

class Cancelled extends Error {}
// JobSource has DISCOVERY in the schema; createJob's parameter type predates it.

type Ctx = { run: AgentRun; search: SavedSearch; steps: { idx: number; kind: string; status: string; data: Prisma.JsonValue }[] };

@Injectable()
export class AgentService implements OnModuleInit {
  private log = new Logger('Agent');
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private mail: MailService,
    private jobs: JobsService,
    private config: ConfigService<Env, true>,
    @Inject(DISCOVERY_RUNNER) private runner: DiscoveryRunner,
    @InjectQueue(AGENT_QUEUE) private queue: Queue<AgentJob | Record<string, never>>,
    private cvs: CvService,
  ) {}

  async onModuleInit() {
    if (process.env.AGENT_SCHEDULER === 'off') return;
    await this.queue.upsertJobScheduler('agent-tick', { every: TICK_EVERY_MS }, { name: 'tick', opts: { removeOnComplete: 50, removeOnFail: 50 } })
      .catch((e: Error) => this.log.error(`could not register the agent tick: ${e.message}`));
  }

  // ---- API ----

  private async monthUsage(workspaceId: string, db: Prisma.TransactionClient = this.prisma) {
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const used = await db.agentRun.count({ where: { workspaceId, createdAt: { gte: monthStartUtc() } } });
    return { plan: ws.plan as Plan, used, limit: PLAN_LIMITS[ws.plan as Plan].agentRunsPerMonth };
  }

  async start(actorId: string, workspaceId: string, searchId: string) {
    const search = await this.prisma.savedSearch.findFirst({ where: { id: searchId, workspaceId }, select: { id: true, name: true } });
    if (!search) throw new NotFoundException('Saved search not found');
    // The advisory lock serialises starts per search, so two clicks can't both pass the "one active run" check.
    const run = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agent:${searchId}`}))`;
      const u = await this.monthUsage(workspaceId, tx);
      if (!withinLimit(u.plan, 'agentRunsPerMonth', u.used)) {
        throw new HttpException(`Your ${u.plan} plan allows ${u.limit} agent runs per month. Upgrade for more.`, 402);
      }
      if (await tx.agentRun.count({ where: { searchId, workspaceId, status: { in: [...ACTIVE] } } })) {
        throw new ConflictException('The agent is already running this search');
      }
      return tx.agentRun.create({ data: { workspaceId, searchId, trigger: 'MANUAL', triggeredById: actorId } });
    });
    const jobId = `run-${run.id}`;
    await this.queue.add('run', { runId: run.id }, { ...jobOpts, jobId });
    await this.prisma.agentRun.updateMany({ where: { id: run.id, workspaceId }, data: { queueJobId: jobId } });
    await this.audit.record({ action: 'agent.run_started', actorId, workspaceId, target: run.id, metadata: { searchId, search: search.name, trigger: 'MANUAL' } });
    return this.get(workspaceId, run.id);
  }

  async list(workspaceId: string, page = 1, pageSize = 20) {
    const [items, total, usage] = await Promise.all([
      this.prisma.agentRun.findMany({
        where: { workspaceId }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize,
        include: { search: { select: { id: true, name: true } }, triggeredBy: { select: { id: true, name: true } } },
      }),
      this.prisma.agentRun.count({ where: { workspaceId } }),
      this.monthUsage(workspaceId),
    ]);
    return { items, total, page, pageSize, usage: { used: usage.used, limit: usage.limit } };
  }

  async get(workspaceId: string, runId: string) {
    const run = await this.prisma.agentRun.findFirst({
      where: { id: runId, workspaceId },
      include: {
        steps: { orderBy: { idx: 'asc' } },
        search: { select: { id: true, name: true, autoDraft: true, minScore: true, maxDrafts: true, autoRequestApproval: true, autoSubmit: true } },
        triggeredBy: { select: { id: true, name: true } },
      },
    });
    if (!run) throw new NotFoundException('Run not found');
    const applications = await this.prisma.application.findMany({
      where: { workspaceId, agentRunId: run.id }, orderBy: { createdAt: 'asc' },
      select: { id: true, status: true, matchScore: true, coverSource: true, submitState: true, createdAt: true, job: { select: { id: true, title: true, company: true, url: true, location: true, remote: true } } },
    });
    return { ...run, applications };
  }

  async cancel(actorId: string, workspaceId: string, runId: string) {
    const run = await this.prisma.agentRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException('Run not found');
    // Conditional on status: a run that finished meanwhile stays finished.
    const { count } = await this.prisma.agentRun.updateMany({
      where: { id: runId, workspaceId, status: { in: [...ACTIVE] } }, data: { status: 'CANCELLED', finishedAt: new Date() },
    });
    if (!count) throw new ConflictException('Only queued or running runs can be cancelled');
    // A queued job is dropped; a running one notices between steps.
    if (run.queueJobId) {
      const job = await this.queue.getJob(run.queueJobId);
      if (job && (await job.isWaiting().catch(() => false) || await job.isDelayed().catch(() => false))) await job.remove().catch(() => undefined);
    }
    await this.audit.record({ action: 'agent.run_cancelled', actorId, workspaceId, target: runId });
    return this.get(workspaceId, runId);
  }

  // ---- scheduler ----

  /** Every 15 minutes: enqueue scheduled searches that are due. Returns the run ids it created. */
  async tick(now = new Date()) {
    const searches = await this.prisma.savedSearch.findMany({ where: { schedule: { in: ['DAILY', 'WEEKLY'] } } });
    const created: string[] = [];
    for (const s of searches.filter((x) => isDue(x, now))) {
      const jobId = scheduledJobId(s.id, s.schedule, now);
      try {
        const run = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agent:${s.id}`}))`;
          // Same slot already enqueued (by an earlier tick or another API instance): skip.
          if (await tx.agentRun.count({ where: { searchId: s.id, queueJobId: jobId } })) return null;
          if (await tx.agentRun.count({ where: { searchId: s.id, status: { in: [...ACTIVE] } } })) return null;
          const u = await this.monthUsage(s.workspaceId, tx);
          if (!withinLimit(u.plan, 'agentRunsPerMonth', u.used)) return null;
          return tx.agentRun.create({ data: { workspaceId: s.workspaceId, searchId: s.id, trigger: 'SCHEDULE', queueJobId: jobId } });
        });
        if (!run) continue;
        await this.queue.add('run', { runId: run.id }, { ...jobOpts, jobId });
        await this.audit.record({ action: 'agent.run_started', workspaceId: s.workspaceId, target: run.id, metadata: { searchId: s.id, trigger: 'SCHEDULE' } });
        created.push(run.id);
      } catch (e) {
        this.log.error(`tick could not enqueue search ${s.id}: ${(e as Error).message}`);
      }
    }
    return created;
  }

  // ---- worker ----

  /**
   * Runs one AgentRun. Each step is recorded; on a BullMQ retry, steps already recorded are skipped and their
   * stored data reused. Only the last attempt records a failure; earlier ones rethrow so BullMQ retries.
   */
  async execute(runId: string, lastAttempt: boolean) {
    const first = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    if (!first || !ACTIVE.includes(first.status as (typeof ACTIVE)[number])) return first?.status ?? null;
    const claimed = await this.prisma.agentRun.updateMany({
      where: { id: runId, status: { in: [...ACTIVE] } }, data: { status: 'RUNNING', startedAt: first.startedAt ?? new Date(), error: null },
    });
    if (!claimed.count) return null;
    let kind: StepKind = 'discover';
    let ctx: Ctx | null = null;
    try {
      const search = first.searchId ? await this.prisma.savedSearch.findFirst({ where: { id: first.searchId, workspaceId: first.workspaceId } }) : null;
      if (!search) throw new Error('The saved search for this run was deleted');
      ctx = { run: first, search, steps: await this.prisma.agentStep.findMany({ where: { runId }, orderBy: { idx: 'asc' } }) };
      const done = doneKinds(ctx.steps);
      const dataOf = <T>(k: StepKind) => ctx!.steps.find((s) => s.kind === k)?.data as T | undefined;

      kind = 'discover';
      if (!done.has(kind)) await this.discover(ctx);
      const leadIds = dataOf<{ leadIds: string[] }>('discover')?.leadIds ?? [];

      kind = 'shortlist';
      await this.checkCancelled(runId);
      if (!done.has(kind)) await this.shortlist(ctx, leadIds);
      const picked = dataOf<{ leadIds: string[] }>('shortlist')?.leadIds ?? [];

      kind = 'draft';
      await this.checkCancelled(runId);
      if (!done.has(kind)) await this.draft(ctx, picked);

      kind = 'notify';
      await this.checkCancelled(runId);
      const totals = await this.totals(ctx);
      if (!done.has(kind)) await this.notify(ctx, leadIds.length, totals.drafts);

      const status = totals.drafts > 0 ? 'NEEDS_REVIEW' : 'DONE';
      await this.prisma.agentRun.updateMany({ where: { id: runId, status: 'RUNNING' }, data: { status, finishedAt: new Date() } });
      if (ctx.run.triggeredById) await this.audit.record({ action: 'agent.run_finished', actorId: ctx.run.triggeredById, workspaceId: ctx.run.workspaceId, target: runId, metadata: { status, ...totals } });
      return status;
    } catch (e) {
      if (e instanceof Cancelled) return 'CANCELLED';
      const message = ((e as Error).message || 'Unknown error').slice(0, 500);
      if (!lastAttempt) throw e;
      if (ctx) await this.step(ctx, kind, 'failed', `Failed: ${message.slice(0, 200)}`).catch(() => undefined);
      await this.prisma.agentRun.updateMany({ where: { id: runId, status: 'RUNNING' }, data: { status: 'FAILED', error: message, finishedAt: new Date() } });
      this.log.warn(`run ${runId} failed at ${kind}: ${message}`);
      return 'FAILED';
    }
  }

  private async checkCancelled(runId: string) {
    const r = await this.prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true } });
    if (r?.status !== 'RUNNING') throw new Cancelled();
  }

  private async step(ctx: Ctx, kind: StepKind, status: 'ok' | 'skipped' | 'failed', message: string, data?: Prisma.InputJsonValue) {
    const idx = ctx.steps.length ? Math.max(...ctx.steps.map((s) => s.idx)) + 1 : 0;
    const row = await this.prisma.agentStep.create({ data: { runId: ctx.run.id, idx, kind, status, message, data } });
    ctx.steps.push(row);
  }

  private async discover(ctx: Ctx) {
    const actorId = ctx.run.triggeredById ?? undefined;
    const r = await this.runner.runSearch(ctx.run.workspaceId, ctx.search.id, { actorId });
    const leadIds = r.leads.map((l) => l.id);
    await this.prisma.$transaction([
      this.prisma.agentRun.updateMany({ where: { id: ctx.run.id }, data: { leadsFound: leadIds.length } }),
      this.prisma.savedSearch.updateMany({ where: { id: ctx.search.id, workspaceId: ctx.run.workspaceId }, data: { lastRunAt: new Date() } }),
    ]);
    const errs = r.errors.length ? `; ${r.errors.length} source${r.errors.length === 1 ? '' : 's'} failed (${r.errors.map((x) => x.source).join(', ')})` : '';
    await this.step(ctx, 'discover', 'ok', `Found ${r.found} job${r.found === 1 ? '' : 's'}, ${r.created} new${errs}`, {
      leadIds, found: r.found, created: r.created, updated: r.updated, errors: r.errors.slice(0, 10).map((x) => ({ source: x.source, message: x.message.slice(0, 200) })),
    });
  }

  private async shortlist(ctx: Ctx, leadIds: string[]) {
    const leads = leadIds.length
      ? await this.prisma.jobLead.findMany({ where: { id: { in: leadIds }, workspaceId: ctx.run.workspaceId }, select: { id: true, score: true, status: true, jobId: true, foundAt: true } })
      : [];
    const tailor = ctx.search.autoTailor && ctx.search.autoDraft;
    const picked = shortlist(leads, leadIds, ctx.search.minScore, ctx.search.maxDrafts, tailor);
    const toTailor = picked.filter((l) => needsTailor(l.score, ctx.search.minScore)).length;
    const msg = picked.length
      ? `Shortlisted ${picked.length} lead${picked.length === 1 ? '' : 's'} ${toTailor ? `(${picked.length - toTailor} scoring ${ctx.search.minScore}+, ${toTailor} to get a tailored CV)` : `scoring ${ctx.search.minScore}+`}`
      : leads.length ? `No new lead scored ${tailor ? Math.max(0, ctx.search.minScore - TAILOR_MARGIN) : ctx.search.minScore} or more` : 'Nothing to shortlist';
    await this.step(ctx, 'shortlist', 'ok', msg, { leadIds: picked.map((l) => l.id) });
  }

  private async draft(ctx: Ctx, leadIds: string[]) {
    const { run, search } = ctx;
    if (!search.autoDraft) return this.step(ctx, 'draft', 'skipped', 'Auto-draft is off for this search, so no applications were drafted');
    if (!search.cvId) return this.step(ctx, 'draft', 'skipped', 'Pick a CV on this search to let the agent draft applications');
    if (!leadIds.length) return this.step(ctx, 'draft', 'skipped', 'No leads to draft');

    const candidate = run.trigger === 'MANUAL' ? run.triggeredById : search.createdById;
    const membership = candidate ? await this.prisma.membership.findUnique({ where: { userId_workspaceId: { userId: candidate, workspaceId: run.workspaceId } }, select: { role: true } }) : null;
    const actor = resolveActor(run, search, () => (membership?.role as Role | undefined) ?? null);
    if (!actor.ok) return this.step(ctx, 'draft', 'skipped', actor.reason);

    const cv = await this.prisma.cvVersion.findFirst({ where: { cvId: search.cvId, cv: { workspaceId: run.workspaceId } }, orderBy: { number: 'desc' }, select: { id: true, number: true } });
    if (!cv) return this.step(ctx, 'draft', 'skipped', 'The CV on this search no longer exists');

    const leads = await this.prisma.jobLead.findMany({ where: { id: { in: leadIds }, workspaceId: run.workspaceId } });
    const order = new Map(leadIds.map((id, i) => [id, i]));
    leads.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const drafted: string[] = [];
    const tailored: { applicationId: string; version: number; before: number | null; after: number | null }[] = [];
    const errors: { lead: string; message: string }[] = [];
    let usedAi = false;
    for (const lead of leads) {
      await this.checkCancelled(run.id);
      try {
        const jobId = await this.importLead(actor.actorId, run.workspaceId, lead);
        // Retry safety: an application this run already drafted for the job is reused, not duplicated.
        let app = await this.prisma.application.findFirst({ where: { workspaceId: run.workspaceId, agentRunId: run.id, jobId }, select: { id: true, coverLetter: true, coverSource: true, cvVersionId: true } });
        if (!app) {
          // A weak match gets its own CV version first: the same facts, reordered and reworded for this job (fact-guarded).
          const t = search.autoTailor && needsTailor(lead.score, search.minScore) ? await this.tailorFor(actor.actorId, run.workspaceId, search.cvId, jobId) : null;
          const versionId = t?.versionId ?? cv.id;
          const created = await this.jobs.createApplication(actor.actorId, run.workspaceId, { jobId, cvVersionId: versionId, notes: `Drafted by the job agent from "${search.name}"${t ? ` with CV v${t.number}, tailored for this job` : ''}` });
          await this.prisma.application.updateMany({ where: { id: created.id, workspaceId: run.workspaceId }, data: { agentRunId: run.id, ...(t ? { baseScore: lead.score } : {}) } });
          if (t) {
            if (t.ai) usedAi = true;
            tailored.push({ applicationId: created.id, version: t.number, before: lead.score, after: created.matchScore });
          }
          app = { id: created.id, coverLetter: null, coverSource: null, cvVersionId: versionId };
        }
        if (!app.coverLetter) app = { ...(await this.jobs.generateCoverLetter(actor.actorId, run.workspaceId, app.id, app.cvVersionId ?? cv.id)), cvVersionId: app.cvVersionId };
        if (app.coverSource === 'AI') usedAi = true;
        drafted.push(app.id);
      } catch (e) {
        // The plan's application limit ends drafting for this run; other errors only skip that lead.
        if (e instanceof HttpException && e.getStatus() === 402) {
          errors.push({ lead: lead.id, message: 'Monthly application limit reached' });
          break;
        }
        errors.push({ lead: lead.id, message: ((e as Error).message || 'error').slice(0, 200) });
      }
    }
    if (usedAi) await this.prisma.agentRun.updateMany({ where: { id: run.id }, data: { usedAi: true } });
    const approval = search.autoRequestApproval && drafted.length ? await this.requestApproval(actor.actorId, membership!.role as Role, run.workspaceId, drafted) : null;
    const tail = errors.length ? `; ${errors.length} could not be drafted` : '';
    const n = drafted.length;
    const where = !approval
      ? `${n === 1 ? 'It waits' : 'They wait'} in Draft for your review`
      : approval.sent.length === n
        ? `${n === 1 ? 'It was' : 'All were'} sent for approval. Nothing is submitted until an admin approves ${n === 1 ? 'it' : 'each one'}`
        : `${approval.sent.length} sent for approval; ${approval.failed.length} stayed in Draft (${approval.failed[0]?.message ?? 'see each draft'})`;
    const withCv = tailored.length
      ? `with a cover letter (${tailored.length} with a CV version tailored to the job, ${n - tailored.length} with CV v${cv.number})`
      : `with CV v${cv.number} and a cover letter`;
    const msg = `Drafted ${n} application${n === 1 ? '' : 's'} ${withCv}. ${where}${tail}`;
    await this.step(ctx, 'draft', drafted.length || !errors.length ? 'ok' : 'failed', msg, {
      applicationIds: drafted, errors, tailored, ...(approval ? { requestedApproval: approval.sent, approvalErrors: approval.failed } : {}),
    });
  }

  /**
   * Saves a CV version tailored to the job (CvService.tailor: AI when available, else rules; the fact guard reverts any
   * invented fact). Returns null when the CV can't be tailored, so the draft falls back to the search's CV.
   */
  private async tailorFor(actorId: string, workspaceId: string, cvId: string | null, jobId: string) {
    if (!cvId) return null;
    const job = await this.prisma.jobPosting.findFirst({ where: { id: jobId, workspaceId }, select: { title: true, company: true, description: true } });
    if (!job) return null;
    try {
      const r = await this.cvs.tailor(actorId, workspaceId, cvId, { jobDescription: job.description.slice(0, 20_000), jobTitle: `${job.title} at ${job.company}`.slice(0, 120) });
      const v = r.version == null ? null : await this.prisma.cvVersion.findFirst({ where: { cvId, number: r.version, cv: { workspaceId } }, select: { id: true } });
      return v ? { versionId: v.id, number: r.version!, ai: r.source === 'AI_TAILORED' } : null;
    } catch (e) {
      this.log.warn(`tailoring for job ${jobId} failed: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * DRAFT -> PENDING_APPROVAL through the normal transition, as the run's actor with their real role. The agent never
   * approves: that edge needs content.approve and a human. Already-requested drafts (a retried run) are left alone.
   */
  private async requestApproval(actorId: string, role: Role, workspaceId: string, ids: string[]) {
    const sent: string[] = [];
    const failed: { id: string; message: string }[] = [];
    for (const id of ids) {
      const a = await this.prisma.application.findFirst({ where: { id, workspaceId }, select: { status: true } });
      if (a?.status === 'PENDING_APPROVAL') { sent.push(id); continue; }
      if (a?.status !== 'DRAFT') continue;
      try {
        await this.jobs.transition({ id: actorId, role }, workspaceId, id, 'PENDING_APPROVAL', 'Sent for approval by the job agent');
        sent.push(id);
      } catch (e) {
        failed.push({ id, message: ((e as Error).message || 'error').slice(0, 200) });
      }
    }
    return { sent, failed };
  }

  /** Lead -> JobPosting, reusing the posting when this URL is already in the workspace. */
  private async importLead(actorId: string, workspaceId: string, lead: { id: string; jobId: string | null; url: string | null; title: string; company: string; location: string | null; remote: boolean; snippet: string; applyEmail?: string | null }) {
    if (lead.jobId && (await this.prisma.jobPosting.count({ where: { id: lead.jobId, workspaceId } }))) return lead.jobId;
    let jobId: string;
    try {
      const job = await this.jobs.createJob(actorId, workspaceId, {
        title: lead.title.slice(0, 200), company: lead.company.slice(0, 200), location: lead.location?.slice(0, 200) ?? undefined,
        remote: lead.remote, description: lead.snippet || `${lead.title} at ${lead.company}`, url: lead.url ?? undefined, applyEmail: lead.applyEmail ?? undefined,
      }, 'DISCOVERY');
      jobId = job.id;
    } catch (e) {
      if (!(e instanceof ConflictException) || !lead.url) throw e;
      const existing = await this.prisma.jobPosting.findFirst({ where: { workspaceId, url: lead.url }, select: { id: true } });
      if (!existing) throw e;
      jobId = existing.id;
    }
    await this.prisma.jobLead.updateMany({ where: { id: lead.id, workspaceId }, data: { status: 'IMPORTED', jobId } });
    return jobId;
  }

  private async totals(ctx: Ctx) {
    const drafts = await this.prisma.application.count({ where: { workspaceId: ctx.run.workspaceId, agentRunId: ctx.run.id } });
    await this.prisma.agentRun.updateMany({ where: { id: ctx.run.id }, data: { applicationsDrafted: drafts } });
    return { drafts };
  }

  private async notify(ctx: Ctx, leads: number, drafts: number) {
    if (!leads) return this.step(ctx, 'notify', 'skipped', 'Nothing found, so no email was sent');
    const { run } = ctx;
    const members = await this.prisma.membership.findMany({
      where: { workspaceId: run.workspaceId, OR: [{ role: { in: ['OWNER', 'ADMIN'] } }, ...(run.triggeredById ? [{ userId: run.triggeredById }] : [])] },
      select: { user: { select: { email: true, name: true } } },
    });
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: run.workspaceId }, select: { name: true } });
    const url = `${this.config.get('APP_URL', { infer: true })}/w/${run.workspaceId}/agent/runs/${run.id}`;
    const pending = await this.prisma.application.count({ where: { workspaceId: run.workspaceId, agentRunId: run.id, status: 'PENDING_APPROVAL' } });
    const seen = new Set<string>();
    for (const { user } of members) {
      if (seen.has(user.email)) continue;
      seen.add(user.email);
      await this.mail.send(user.email, runSummary({ name: user.name, workspace: ws.name, search: ctx.search.name, leads, drafts, url, pending }));
    }
    await this.step(ctx, 'notify', 'ok', `Emailed ${seen.size} ${seen.size === 1 ? 'person' : 'people'} a summary`);
  }
}
