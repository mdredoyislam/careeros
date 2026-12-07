import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { can, PLAN_LIMITS, withinLimit, type Role } from '@careeros/shared';
import type { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { AiService, AiUnavailableError } from '../ai/ai.service';
import { AiLearningService } from '../ai/learning';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { MailService } from '../mail/mail.module';
import { esc, type Rendered } from '../mail/templates';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePostDto, DraftDto, UpdatePostDto } from './dto';
import { inventedNumbers, ruleDrafts, type Variant } from './drafts';
import { PUBLISHER, PublishError, type Publisher } from './publisher';
import { postReady } from './templates';
import { compose, fitToPlatform, PLATFORM_RULES, validatePost } from './platform';
import { transition, type PostAction, type PostStatus } from './workflow';

export const CONTENT_QUEUE = 'content';
export interface FireJob { postId: string; at: string }
export const jobIdFor = (postId: string) => `post-${postId}`; // BullMQ rejects ':' in custom ids

const userBrief = { select: { id: true, name: true, email: true } } as const;
/** Platforms that can publish through their API, the scope each needs, and what to call the account. */
export const AUTO_PUBLISH: Record<'LINKEDIN' | 'X' | 'FACEBOOK', { scope: string; account: string }> = {
  LINKEDIN: { scope: 'w_member_social', account: 'LinkedIn account' },
  X: { scope: 'tweet.write', account: 'X account' },
  FACEBOOK: { scope: 'pages_manage_posts', account: 'Facebook Page' },
};
export const LINKEDIN_POST_SCOPE = AUTO_PUBLISH.LINKEDIN.scope;
const autoPublishable = (p: string): p is keyof typeof AUTO_PUBLISH => p in AUTO_PUBLISH;
const label = (p: string) => PLATFORM_RULES[p as keyof typeof PLATFORM_RULES]?.label ?? p;
/** queueJobId while a publish request is in flight: a retry that sees it must not send again. */
const publishingId = (jobId: string) => `${jobId}-publishing`;
type FirePost = Prisma.PostGetPayload<object>;
const minDelayMs = () => Number(process.env.CONTENT_MIN_DELAY_MS ?? 60_000);

const AiDrafts = z.object({
  variants: z.array(z.object({ body: z.string(), hashtags: z.array(z.string()) })).min(1).max(3),
});

const SYSTEM = `You write social media posts for a job seeker's professional profile.
Rules, all mandatory:
- Use ONLY the topic and the facts the user supplies. Never invent achievements, numbers, employers, titles, dates, metrics, awards or quotes.
- If there are no facts, write about the topic itself without claiming anything happened.
- Write in the requested tone. No placeholder brackets. Plain text, no markdown.
- Respect the platform's character limit for body plus hashtags, and its hashtag limit. Hashtags without the # sign.
- Return 1 to 3 clearly different variants.`;

type Actor = { id: string; role: Role };
const postPrompt = (dto: DraftDto & { facts: string[] }) => {
  const rule = PLATFORM_RULES[dto.platform];
  return JSON.stringify({ platform: rule.label, maxCharacters: rule.maxChars, maxHashtags: rule.maxHashtags, tone: dto.tone, topic: dto.topic, facts: dto.facts });
};
const AUDIT: Record<PostAction, string> = {
  edit: 'post.updated', submit: 'post.submitted', approve: 'post.approved', reject: 'post.rejected',
  schedule: 'post.scheduled', cancel: 'post.cancelled', fire: 'post.ready', fail: 'post.failed', publish: 'post.published', markPublished: 'post.marked_published',
};

@Injectable()
export class ContentService {
  private log = new Logger('Content');
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private ai: AiService,
    private mail: MailService,
    private config: ConfigService<Env, true>,
    @Inject(PUBLISHER) private publisher: Publisher,
    @InjectQueue(CONTENT_QUEUE) private queue: Queue<FireJob>,
    private learning: AiLearningService,
  ) {}

  async draft(workspaceId: string, dto: DraftDto) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const facts = dto.facts ?? [];
    if (await this.ai.engineForWorkspace(workspaceId, ws.plan)) {
      try {
        const variants = await this.aiDrafts({ ...dto, facts }, ws.plan, workspaceId);
        if (variants.length) return { variants, source: 'ai' as const };
      } catch (e) {
        if (!(e instanceof AiUnavailableError)) throw e;
        this.log.warn(`AI drafting unavailable, using templates: ${e.message}`);
      }
    }
    return { variants: ruleDrafts({ ...dto, facts }), source: 'rules' as const };
  }

  private async aiDrafts(dto: DraftDto & { facts: string[] }, plan: 'FREE' | 'PRO', workspaceId: string): Promise<Variant[]> {
    const user = postPrompt(dto);
    const extra = await this.learning.context(workspaceId, 'POST', dto.topic);
    // Web snippets are context only: the number check below still accepts only the user's own topic and facts.
    const out = await this.ai.structured(AiDrafts, SYSTEM, [user, extra.text].filter(Boolean).join('\n\n'), { effort: 'low', maxTokens: 4000, plan, workspaceId });
    // Belt and braces for "never invent achievements": drop any variant citing a number the user never gave.
    return out.variants
      .filter((v) => !inventedNumbers(v.body, [dto.topic, ...dto.facts]).length)
      .map((v) => ({ ...fitToPlatform(dto.platform, v.body, v.hashtags), source: 'ai' as const }))
      .filter((v) => !validatePost(dto.platform, v.body, v.hashtags).length);
  }

  list(workspaceId: string, status?: string) {
    return this.prisma.post.findMany({
      where: { workspaceId, ...(status ? { status: status as PostStatus } : {}) },
      orderBy: [{ updatedAt: 'desc' }], take: 200,
      include: { createdBy: userBrief, approvedBy: userBrief },
    });
  }

  async get(workspaceId: string, id: string) {
    const post = await this.prisma.post.findFirst({
      where: { id, workspaceId },
      include: { createdBy: userBrief, approvedBy: userBrief, events: { orderBy: { createdAt: 'asc' }, include: { actor: userBrief } } },
    });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  private async find(workspaceId: string, id: string) {
    const post = await this.prisma.post.findFirst({ where: { id, workspaceId } });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  private assertValid(platform: keyof typeof PLATFORM_RULES, body: string, hashtags: string[]) {
    const issues = validatePost(platform, body, hashtags);
    if (issues.length) throw new BadRequestException(issues);
  }

  async create(actor: Actor, workspaceId: string, dto: CreatePostDto) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const used = await this.prisma.post.count({ where: { workspaceId, createdAt: { gte: monthStart } } });
    if (!withinLimit(ws.plan, 'postsPerMonth', used)) {
      throw new HttpException(`Your ${ws.plan} plan allows ${PLAN_LIMITS[ws.plan].postsPerMonth} posts per month. Upgrade to create more.`, 402);
    }
    const hashtags = dto.hashtags ?? [];
    this.assertValid(dto.platform, dto.body, hashtags);
    const post = await this.prisma.post.create({
      data: {
        workspaceId, platform: dto.platform, body: dto.body, hashtags, source: dto.source ?? 'manual', createdById: actor.id,
        events: { create: { actorId: actor.id, to: 'DRAFT', note: 'Created' } },
      },
    });
    await this.audit.record({ action: 'post.created', actorId: actor.id, workspaceId, target: post.id, metadata: { platform: post.platform } });
    return post;
  }

  /** Applies a state-machine action. The status check is part of the UPDATE so concurrent actions can't both win. */
  private async move(actor: Actor | null, post: { id: string; workspaceId: string; status: PostStatus }, action: PostAction, data: Prisma.PostUncheckedUpdateManyInput = {}, note?: string) {
    const t = transition(post.status, action, actor?.role ?? null);
    if (!t.ok) throw t.code === 403 ? new ForbiddenException(t.message) : new BadRequestException(t.message);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.post.updateMany({ where: { id: post.id, workspaceId: post.workspaceId, status: post.status }, data: { ...data, status: t.to } });
      if (!count) throw new ConflictException('This post changed meanwhile. Refresh and try again.');
      await tx.postEvent.create({ data: { postId: post.id, actorId: actor?.id ?? null, from: post.status, to: t.to, note } });
    });
    if (actor) await this.audit.record({ action: AUDIT[action], actorId: actor.id, workspaceId: post.workspaceId, target: post.id, metadata: { from: post.status, to: t.to } });
    return this.get(post.workspaceId, post.id);
  }

  async update(actor: Actor, workspaceId: string, id: string, dto: UpdatePostDto) {
    const post = await this.find(workspaceId, id);
    const platform = dto.platform ?? post.platform;
    const body = dto.body ?? post.body;
    const hashtags = dto.hashtags ?? post.hashtags;
    this.assertValid(platform, body, hashtags);
    if (post.status === 'DRAFT') {
      const t = transition(post.status, 'edit', actor.role);
      if (!t.ok) throw new ForbiddenException(t.message);
      await this.prisma.post.updateMany({ where: { id, workspaceId }, data: { platform, body, hashtags, autoPublish: false, connectionId: null } });
      await this.audit.record({ action: 'post.updated', actorId: actor.id, workspaceId, target: id });
      return this.get(workspaceId, id);
    }
    // Auto-publish was an approver's decision about this exact text, so an edit drops it.
    return this.move(actor, post, 'edit', { platform, body, hashtags, approvedById: null, approvedAt: null, error: null, autoPublish: false, connectionId: null }, 'Edited; needs approval again');
  }

  async submit(actor: Actor, workspaceId: string, id: string) {
    return this.move(actor, await this.find(workspaceId, id), 'submit', { error: null }, 'Submitted for approval');
  }

  async approve(actor: Actor, workspaceId: string, id: string, note?: string) {
    const post = await this.find(workspaceId, id);
    const out = await this.move(actor, post, 'approve', { approvedById: actor.id, approvedAt: new Date() }, note || 'Approved');
    // Style example only: the topic it was drafted from isn't stored, so there is no honest prompt for a training copy.
    await this.learning.remember({ workspaceId, kind: 'POST', refId: post.id, context: `${label(post.platform)} post`, output: compose(post.body, post.hashtags) });
    return out;
  }

  async reject(actor: Actor, workspaceId: string, id: string, note?: string) {
    return this.move(actor, await this.find(workspaceId, id), 'reject', {}, note ? `Changes requested: ${note}` : 'Changes requested');
  }

  async schedule(actor: Actor, workspaceId: string, id: string, scheduledFor: string, opts: { autoPublish?: boolean; connectionId?: string } = {}) {
    const post = await this.find(workspaceId, id);
    const t = transition(post.status, 'schedule', actor.role);
    if (!t.ok) throw t.code === 403 ? new ForbiddenException(t.message) : new BadRequestException(t.message);
    const autoPublish = opts.autoPublish === true;
    if (autoPublish) await this.assertCanAutoPublish(actor, post, opts.connectionId);
    const at = new Date(scheduledFor);
    const delay = at.getTime() - Date.now();
    const min = minDelayMs();
    if (Number.isNaN(delay) || delay < min) {
      throw new BadRequestException(min >= 60_000 ? `Pick a time at least ${Math.round(min / 60_000)} minute(s) in the future` : 'Pick a time in the future');
    }
    const jobId = jobIdFor(id);
    await this.removeJob(jobId);
    await this.queue.add('fire', { postId: id, at: at.toISOString() }, { jobId, delay, removeOnComplete: true, removeOnFail: true, attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
    try {
      const when = `${post.status === 'SCHEDULED' ? 'Rescheduled' : 'Scheduled'} for ${at.toISOString()}`;
      return await this.move(actor, post, 'schedule', { scheduledFor: at, queueJobId: jobId, error: null, autoPublish, connectionId: autoPublish ? opts.connectionId! : null },
        autoPublish ? `${when}; will be published on ${label(post.platform)} automatically` : when);
    } catch (e) {
      if (post.status !== 'SCHEDULED') await this.removeJob(jobId);
      throw e;
    }
  }

  /** Auto-publishing posts without a human pressing "post", so only an approver may opt in, and only via a usable OAuth account for that platform. */
  private async assertCanAutoPublish(actor: Actor, post: { platform: string; workspaceId: string }, connectionId?: string) {
    if (!can(actor.role, 'content.approve')) throw new ForbiddenException('Only admins and owners can turn on auto-publish');
    if (!autoPublishable(post.platform)) throw new BadRequestException(`${label(post.platform)} posts can't be auto-published. You'll get a reminder to post by hand.`);
    const { scope, account } = AUTO_PUBLISH[post.platform];
    const name = label(post.platform);
    if (!connectionId) throw new BadRequestException(`Pick the ${account} to publish with`);
    const c = await this.prisma.connection.findFirst({ where: { id: connectionId, workspaceId: post.workspaceId }, select: { platform: true, authType: true, status: true, scopes: true } });
    if (!c || c.platform !== post.platform || c.authType !== 'OAUTH') throw new BadRequestException(`Connect ${post.platform === 'FACEBOOK' ? 'a Facebook Page' : name} with sign-in on the Profiles page to auto-publish`);
    if (c.status !== 'CONNECTED') throw new BadRequestException(`That ${account} needs to be reconnected`);
    if (!c.scopes.includes(scope)) throw new BadRequestException(`That ${account} did not grant permission to post. Reconnect it and allow posting.`);
  }

  /** A human posted a READY post by hand and records it. */
  async markPublished(actor: Actor, workspaceId: string, id: string, externalUrl?: string) {
    return this.move(actor, await this.find(workspaceId, id), 'markPublished', { publishedAt: new Date(), externalUrl: externalUrl ?? null, error: null }, 'Marked as published');
  }

  async cancel(actor: Actor, workspaceId: string, id: string, note?: string) {
    const post = await this.find(workspaceId, id);
    const t = transition(post.status, 'cancel', actor.role);
    if (!t.ok) throw t.code === 403 ? new ForbiddenException(t.message) : new BadRequestException(t.message);
    if (post.queueJobId) await this.removeJob(post.queueJobId);
    return this.move(actor, post, 'cancel', { queueJobId: null }, note || 'Cancelled');
  }

  /**
   * Called by the worker when a schedule comes due. Re-reads the row: a post that was cancelled, edited or
   * rescheduled since the job was queued is left alone. Returns the post when it moved to READY.
   */
  async fire(job: FireJob & { jobId: string }) {
    const post = await this.prisma.post.findUnique({ where: { id: job.postId } });
    if (!post) return null;
    // An earlier attempt died while the publish request was in flight: it may be live, so never send it again.
    if (this.isPublishing(post, job)) return this.publishFallback(post, 'the previous attempt was interrupted', true);
    if (!this.isCurrent(post, job)) return null;
    if (post.autoPublish && post.connectionId && autoPublishable(post.platform)) return this.autoPublish(post, job);
    await this.publisher.prepare(post);
    await this.move(null, post, 'fire', { readyAt: new Date(), queueJobId: null }, 'Due: ready for you to publish');
    await this.audit.record({ action: 'post.ready', workspaceId: post.workspaceId, target: post.id });
    return this.notifyOwner(post.id, (full, to, url) => postReady({ name: to.name, workspace: full.workspace.name, platform: full.platform, body: full.body, hashtags: full.hashtags, url }));
  }

  private async autoPublish(post: FirePost, job: FireJob & { jobId: string }) {
    // Claim the slot first, so a retry of this job knows a request may already have gone out.
    const { count } = await this.prisma.post.updateMany({ where: { id: post.id, status: 'SCHEDULED', queueJobId: job.jobId }, data: { queueJobId: publishingId(job.jobId) } });
    if (!count) return null;
    let externalUrl: string | null;
    try {
      ({ externalUrl } = await this.publisher.publish(post));
    } catch (e) {
      // Anything but a clean refusal might have reached the network.
      const ambiguous = !(e instanceof PublishError) || e.ambiguous;
      return this.publishFallback(post, (e as Error).message || 'unknown error', ambiguous);
    }
    try {
      await this.move(null, post, 'publish', { publishedAt: new Date(), externalUrl, queueJobId: null, error: null }, `Published on ${label(post.platform)}`);
    } catch (e) {
      // Cancelled while the request was in flight: it is live anyway, so keep the link where people will see it.
      this.log.warn(`post ${post.id} published but could not move: ${(e as Error).message}`);
      await this.prisma.post.updateMany({ where: { id: post.id }, data: { publishedAt: new Date(), externalUrl, error: `Published on ${label(post.platform)} after the schedule changed here. Check the post on ${label(post.platform)}.` } });
      return null;
    }
    await this.audit.record({ action: 'post.published', workspaceId: post.workspaceId, target: post.id, metadata: { platform: post.platform, externalUrl } });
    return this.notifyOwner(post.id, (full, to, url) => publishNotice({ name: to.name, workspace: full.workspace.name, network: label(full.platform), text: compose(full.body, full.hashtags), url, externalUrl, outcome: 'published' }));
  }

  /** Publish didn't (certainly) happen: hand the post to a human as READY, with a note saying what to check. */
  private async publishFallback(post: FirePost, reason: string, ambiguous: boolean) {
    const short = reason.replace(/\s+/g, ' ').slice(0, 160);
    const note = ambiguous
      ? `Auto-publish may not have completed (${short}). Check ${label(post.platform)} first; if the post isn't there, publish it by hand.`
      : `Auto-publish failed: ${short}; publish by hand.`;
    await this.move(null, { ...post, status: 'SCHEDULED' }, 'fire', { readyAt: new Date(), queueJobId: null, error: note.slice(0, 500) }, note.slice(0, 500));
    await this.audit.record({ action: 'post.publish_failed', workspaceId: post.workspaceId, target: post.id, metadata: { reason: short, ambiguous } });
    return this.notifyOwner(post.id, (full, to, url) => publishNotice({ name: to.name, workspace: full.workspace.name, network: label(full.platform), text: compose(full.body, full.hashtags), url, externalUrl: null, outcome: ambiguous ? 'unknown' : 'failed', note }));
  }

  /** Emails the approver (or the author when nobody approved it). */
  private async notifyOwner(postId: string, render: (full: Prisma.PostGetPayload<{ include: { workspace: { select: { name: true } }; approvedBy: typeof userBrief; createdBy: typeof userBrief } }>, to: { name: string; email: string }, url: string) => Rendered) {
    const full = await this.prisma.post.findUniqueOrThrow({ where: { id: postId }, include: { workspace: { select: { name: true } }, approvedBy: userBrief, createdBy: userBrief } });
    const to = full.approvedBy ?? full.createdBy;
    await this.mail.send(to.email, render(full, to, `${this.config.get('APP_URL', { infer: true })}/w/${full.workspaceId}/content?post=${full.id}`));
    return full;
  }

  /** Last retry failed: record why so the timeline shows it. */
  async failed(job: FireJob & { jobId: string }, error: string) {
    const post = await this.prisma.post.findUnique({ where: { id: job.postId } });
    if (!post || !(this.isCurrent(post, job) || this.isPublishing(post, job))) return;
    await this.move(null, post, 'fail', { error: error.slice(0, 500), queueJobId: null }, 'Could not prepare the post');
    await this.audit.record({ action: 'post.failed', workspaceId: post.workspaceId, target: post.id, metadata: { error: error.slice(0, 200) } });
  }

  /** A job only counts if the row is still SCHEDULED for the same slot it was queued for. */
  private isCurrent(post: { status: string; queueJobId: string | null; scheduledFor: Date | null }, job: FireJob & { jobId: string }) {
    return post.status === 'SCHEDULED' && post.queueJobId === job.jobId && post.scheduledFor?.toISOString() === job.at;
  }

  private isPublishing(post: { status: string; queueJobId: string | null; scheduledFor: Date | null }, job: FireJob & { jobId: string }) {
    return post.status === 'SCHEDULED' && post.queueJobId === publishingId(job.jobId) && post.scheduledFor?.toISOString() === job.at;
  }

  async removeJob(jobId: string) {
    const job = await this.queue.getJob(jobId);
    if (job) await job.remove().catch((e: Error) => this.log.warn(`could not remove job ${jobId}: ${e.message}`));
  }
}

function publishNotice(p: { name: string; workspace: string; network: string; text: string; url: string; externalUrl: string | null; outcome: 'published' | 'failed' | 'unknown'; note?: string }): Rendered {
  const subject = p.outcome === 'published' ? `Published on ${p.network}` : p.outcome === 'failed' ? 'Auto-publish failed: post it by hand' : `Check ${p.network}: auto-publish may not have finished`;
  const lead = p.outcome === 'published'
    ? `Your approved post in ${p.workspace} is live on ${p.network}.`
    : `${p.note ?? ''} The post in ${p.workspace} is marked ready.`;
  const live = p.externalUrl ? `<p style="margin:12px 0 0;font-size:14px"><a href="${esc(p.externalUrl)}">View it on ${esc(p.network)}</a></p>` : '';
  return {
    subject,
    html: `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(subject)}</h1>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#3f3f46">Hi ${esc(p.name.split(' ')[0] ?? '')}, ${esc(lead)}</p>
<pre style="margin:0;padding:14px 16px;background:#f4f4f5;border-radius:8px;font-family:inherit;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word">${esc(p.text)}</pre>${live}</td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(p.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Open in CareerOS</a></td></tr>
</table></td></tr></table></body></html>`,
    text: `Hi ${p.name}, ${lead}\n\n---\n${p.text}\n---\n${p.externalUrl ? `\nOn ${p.network}: ${p.externalUrl}\n` : ''}\nOpen in CareerOS: ${p.url}`,
  };
}
