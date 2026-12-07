// Auto-apply after approval. Every application still needs an OWNER/ADMIN approval; this only removes the "now go and
// fill in the job site's form" chore for the four ATS we support. One submit at a time, paced per workspace per day,
// never retried automatically: a NEEDS_USER or FAILED outcome waits for a person.
import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLAN_LIMITS, withinLimit, type Plan, type Role } from '@careeros/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { JobsService } from '../jobs/jobs.service';
import type { CvContent } from '../jobs/match';
import { MailService } from '../mail/mail.module';
import { MailboxService } from '../mailbox/mailbox.service';
import { applicationMail, isSendableAddress } from '../mailbox/servers';
import { PrismaService } from '../prisma/prisma.service';
import { APPLY_QUEUE, checkCancel, checkEnqueue, ENQUEUE_FROM, siteFor, type ApplyJob, type Check, type SubmitState } from './rules';
import { APPLY_SUBMITTER, type ApplySubmitter, type SubmitOutcome } from './submitter';
import { appliedMail, needsYouMail } from './templates';

const DAY_MS = 24 * 3_600_000;
const jobOpts = { attempts: 1, removeOnComplete: 500, removeOnFail: 1000 } as const;

function fail(c: Check): never {
  if (c.ok) throw new Error('unreachable');
  if (c.status === 403) throw new ForbiddenException(c.message);
  if (c.status === 409) throw new ConflictException(c.message);
  throw new BadRequestException(c.message);
}

@Injectable()
export class ApplyService implements OnModuleInit {
  private log = new Logger('Apply');
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private mail: MailService,
    private jobs: JobsService,
    private config: ConfigService<Env, true>,
    @Inject(APPLY_SUBMITTER) private submitter: ApplySubmitter,
    @InjectQueue(APPLY_QUEUE) private queue: Queue<ApplyJob>,
    private mailbox: MailboxService,
  ) {}

  /**
   * How this job can be applied to by the agent: a supported ATS form, or an email to the address the ad gives, sent from
   * the workspace's own connected mailbox. Null: apply by hand.
   */
  private async routeFor(workspaceId: string, job: { url: string | null; applyEmail: string | null }) {
    const site = siteFor(job.url);
    if (site) return { kind: 'site' as const, site };
    if (!isSendableAddress(job.applyEmail)) return null;
    const box = await this.mailbox.connected(workspaceId);
    return box ? { kind: 'email' as const, to: job.applyEmail, mailboxId: box.id, from: box.username ?? '' } : null;
  }

  onModuleInit() {
    this.jobs.onApproved((e) => this.afterApproval(e));
  }

  // ---- triggers ----

  /** On every approval: queue when the approver ticked "Apply for me", or the agent drafted it from an autoSubmit search. */
  async afterApproval(e: { actor: { id: string; role: Role }; workspaceId: string; applicationId: string; autoSubmit: boolean }) {
    let reason: 'approver' | 'search' | null = e.autoSubmit ? 'approver' : null;
    if (!reason) {
      const a = await this.prisma.application.findFirst({ where: { id: e.applicationId, workspaceId: e.workspaceId }, select: { agentRunId: true } });
      if (a?.agentRunId) {
        const run = await this.prisma.agentRun.findFirst({ where: { id: a.agentRunId, workspaceId: e.workspaceId }, select: { search: { select: { autoSubmit: true } } } });
        if (run?.search?.autoSubmit) reason = 'search';
      }
    }
    if (!reason) return;
    await this.enqueue(e.actor, e.workspaceId, e.applicationId, reason);
  }

  /** POST …/auto-submit: queue (or retry) for an APPROVED application. */
  async enqueue(actor: { id: string; role: Role }, workspaceId: string, applicationId: string, reason: 'approver' | 'search' | 'manual' = 'manual') {
    const a = await this.prisma.application.findFirst({ where: { id: applicationId, workspaceId }, select: { id: true, status: true, submitState: true, job: { select: { url: true, title: true, company: true, applyEmail: true } } } });
    if (!a) throw new NotFoundException('Application not found');
    const c = checkEnqueue(a, actor.role);
    if (!c.ok) fail(c);
    const route = await this.routeFor(workspaceId, a.job);
    // Conditional on the state we checked, so two clicks can't both queue it.
    const res = await this.prisma.application.updateMany({
      where: { id: a.id, workspaceId, status: 'APPROVED', OR: ENQUEUE_FROM.map((s) => ({ submitState: s })) },
      data: { submitState: 'QUEUED', submitMessage: route?.kind === 'site' ? `Queued to apply on ${route.site.site.label}` : route?.kind === 'email' ? `Queued to email your CV to ${route.to}` : 'Queued', submitProof: null },
    });
    if (res.count !== 1) throw new ConflictException('This application changed meanwhile. Reload and try again.');
    const jobId = `apply-${a.id}-${Date.now()}`;
    await this.queue.add('submit', { applicationId: a.id, workspaceId, actorId: actor.id }, { ...jobOpts, jobId });
    await this.audit.record({ action: 'application.auto_submit_queued', actorId: actor.id, workspaceId, target: `${a.job.title} at ${a.job.company}`, metadata: { applicationId: a.id, reason, site: route?.kind === 'site' ? route.site.site.site : route?.kind === 'email' ? 'EMAIL' : null } });
    return this.status(workspaceId, a.id);
  }

  async cancel(actor: { id: string; role: Role }, workspaceId: string, applicationId: string) {
    const a = await this.prisma.application.findFirst({ where: { id: applicationId, workspaceId }, select: { id: true, submitState: true, job: { select: { title: true, company: true } } } });
    if (!a) throw new NotFoundException('Application not found');
    const c = checkCancel(a, actor.role);
    if (!c.ok) fail(c);
    const res = await this.prisma.application.updateMany({ where: { id: a.id, workspaceId, submitState: 'QUEUED' }, data: { submitState: null, submitMessage: null } });
    if (res.count !== 1) throw new ConflictException('The agent already started. Wait for it to finish.');
    // The worker re-checks QUEUED before starting, so a job that slips past removal is a no-op.
    for (const job of await this.queue.getJobs(['waiting', 'delayed'])) {
      if (job?.data?.applicationId === a.id) await job.remove().catch(() => undefined);
    }
    await this.audit.record({ action: 'application.auto_submit_cancelled', actorId: actor.id, workspaceId, target: `${a.job.title} at ${a.job.company}`, metadata: { applicationId: a.id } });
    return this.status(workspaceId, a.id);
  }

  async status(workspaceId: string, applicationId: string) {
    const a = await this.prisma.application.findFirst({ where: { id: applicationId, workspaceId }, select: { id: true, status: true, submitState: true, submitMessage: true, submitProof: true } });
    if (!a) throw new NotFoundException('Application not found');
    return a;
  }

  // ---- worker ----

  /** Auto-submits that started in the last 24h for this workspace (DONE, RUNNING, NEEDS_USER after a click all count). */
  async usedToday(workspaceId: string, now = new Date()) {
    return this.prisma.auditLog.count({ where: { workspaceId, action: 'application.auto_submit_started', createdAt: { gte: new Date(now.getTime() - DAY_MS) } } });
  }

  async process(job: ApplyJob): Promise<SubmitState | null> {
    const { applicationId, workspaceId, actorId } = job;
    const a = await this.prisma.application.findFirst({
      where: { id: applicationId, workspaceId },
      include: { job: { select: { url: true, title: true, company: true, applyEmail: true } } },
    });
    if (!a || a.submitState !== 'QUEUED') return null; // cancelled, or already handled
    if (a.status !== 'APPROVED') {
      await this.finish(a.id, workspaceId, actorId, a.job, 'NEEDS_USER', 'The application is no longer approved, so the agent did not apply.', null, false);
      return 'NEEDS_USER';
    }
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const used = await this.usedToday(workspaceId);
    if (!withinLimit(ws.plan as Plan, 'autoSubmitsPerDay', used)) {
      const n = PLAN_LIMITS[ws.plan as Plan].autoSubmitsPerDay;
      await this.finish(a.id, workspaceId, actorId, a.job, 'NEEDS_USER', `Your ${ws.plan} plan lets the agent apply to ${n} jobs a day and that's used up. Retry tomorrow or apply by hand${a.job.url ? `: ${a.job.url}` : ''}.`, null, true);
      return 'NEEDS_USER';
    }
    // Claim: only one worker moves QUEUED -> RUNNING.
    const claimed = await this.prisma.application.updateMany({ where: { id: a.id, workspaceId, status: 'APPROVED', submitState: 'QUEUED' }, data: { submitState: 'RUNNING', submitMessage: 'Opening the job site' } });
    if (!claimed.count) return null;
    const cv = a.cvVersionId ? await this.prisma.cvVersion.findFirst({ where: { id: a.cvVersionId, cv: { workspaceId } }, select: { content: true } }) : null;
    if (!cv || !a.coverLetter?.trim()) {
      await this.finish(a.id, workspaceId, actorId, a.job, 'NEEDS_USER', 'The application has no CV version or cover letter, so the agent did not apply.', null, true);
      return 'NEEDS_USER';
    }
    const route = await this.routeFor(workspaceId, a.job);
    if (route) await this.audit.record({ action: 'application.auto_submit_started', actorId, workspaceId, target: `${a.job.title} at ${a.job.company}`, metadata: { applicationId: a.id, site: route.kind === 'site' ? route.site.site.site : 'EMAIL' } });

    let outcome: SubmitOutcome;
    try {
      outcome = route?.kind === 'email'
        ? await this.emailApply(workspaceId, route, a.job, (cv.content ?? {}) as CvContent, a.coverLetter)
        : await this.submitter.submit({ applicationId: a.id, jobUrl: a.job.url, jobTitle: a.job.title, company: a.job.company, cv: (cv.content ?? {}) as CvContent, coverLetter: a.coverLetter });
    } catch (e) {
      // Unknown whether anything was sent: treat like an ambiguous submit, never retry.
      outcome = { status: 'NEEDS_USER', message: `The browser stopped unexpectedly (${((e as Error).message || 'error').slice(0, 200)}). Check whether the application went through before applying by hand${a.job.url ? `: ${a.job.url}` : ''}.` };
    }
    if (outcome.status === 'DONE') {
      try {
        // Recorded as the person who approved/queued it, with their current role, through the normal transition.
        const m = await this.prisma.membership.findUnique({ where: { userId_workspaceId: { userId: actorId, workspaceId } }, select: { role: true } });
        if (!m) throw new Error('the person who queued it is no longer a member');
        await this.jobs.transition({ id: actorId, role: m.role as Role }, workspaceId, a.id, 'SUBMITTED', 'Applied by the agent', { system: true });
      } catch (e) {
        // The site took it; the status move lost a race (someone withdrew it meanwhile). Keep the proof, tell the user.
        this.log.warn(`applied ${a.id} but could not mark it submitted: ${(e as Error).message}`);
        await this.finish(a.id, workspaceId, actorId, a.job, 'DONE', `Applied on the job site, but the status could not be updated (${(e as Error).message}). Mark it submitted by hand.`, outcome.proof, true);
        return 'DONE';
      }
      await this.finish(a.id, workspaceId, actorId, a.job, 'DONE', outcome.message, outcome.proof, true);
      return 'DONE';
    }
    await this.finish(a.id, workspaceId, actorId, a.job, outcome.status, outcome.message, null, outcome.status === 'NEEDS_USER');
    return outcome.status;
  }

  /** Email application: the approved cover letter as the body, the CV version as a PDF, from the user's own mailbox. */
  private async emailApply(workspaceId: string, route: { to: string; mailboxId: string; from: string }, job: { title: string; company: string; url: string | null }, cv: CvContent, coverLetter: string): Promise<SubmitOutcome> {
    const name = typeof cv.basics?.name === 'string' ? cv.basics.name : '';
    const m = applicationMail({ jobTitle: job.title, company: job.company, name, coverLetter });
    let pdf: Buffer;
    try {
      pdf = await this.submitter.resumePdf(cv);
    } catch (e) {
      return { status: 'FAILED', message: `Could not make the CV PDF (${((e as Error).message || 'error').slice(0, 150)}). Nothing was sent.` };
    }
    try {
      const id = await this.mailbox.sendApplication(workspaceId, route.mailboxId, { to: route.to, subject: m.subject, text: m.text, attachment: { filename: m.fileName, content: pdf } });
      return { status: 'DONE', message: `Emailed your CV and cover letter to ${route.to} from ${route.from}.`, proof: `To: ${route.to}\nSubject: ${m.subject}${id ? `\nMessage-ID: ${id}` : ''}` };
    } catch (e) {
      // The provider may or may not have accepted it: never resend on its own.
      this.log.warn(`email apply failed: ${(e as Error).message?.slice(0, 200)}`);
      return { status: 'NEEDS_USER', message: `Sending the email failed. Check your Sent folder before trying again, or send your CV to ${route.to} by hand.` };
    }
  }

  private async finish(id: string, workspaceId: string, actorId: string, job: { url: string | null; title: string; company: string }, state: SubmitState, message: string, proof: string | null, notify: boolean) {
    await this.prisma.application.updateMany({ where: { id, workspaceId }, data: { submitState: state, submitMessage: message.slice(0, 2000), submitProof: proof?.slice(0, 2000) ?? null } });
    const action = state === 'DONE' ? 'application.auto_submit_done' : state === 'FAILED' ? 'application.auto_submit_failed' : 'application.auto_submit_needs_user';
    await this.audit.record({ action, actorId, workspaceId, target: `${job.title} at ${job.company}`, metadata: { applicationId: id, message: message.slice(0, 500) } });
    if (notify || state === 'FAILED') await this.notify(workspaceId, id, job, state, message).catch((e) => this.log.warn(`auto-apply mail failed: ${(e as Error).message}`));
  }

  private async notify(workspaceId: string, id: string, job: { url: string | null; title: string; company: string }, state: SubmitState, message: string) {
    const approvers = await this.prisma.membership.findMany({ where: { workspaceId, role: { in: ['OWNER', 'ADMIN'] } }, select: { user: { select: { email: true, name: true } } } });
    const url = `${this.config.get('APP_URL', { infer: true })}/w/${workspaceId}/jobs/applications/${id}`;
    for (const { user } of approvers) {
      const mail = state === 'DONE' ? appliedMail({ name: user.name, job, url }) : needsYouMail({ name: user.name, job, url, message });
      await this.mail.send(user.email, mail);
    }
  }
}
