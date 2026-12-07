import {
  BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Injectable, Logger, Module, NotFoundException, Param, Post, Query,
  Req, type RawBodyRequest,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLAN_LIMITS, type Plan } from '@careeros/shared';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AuditService } from '../common/audit.service';
import type { Request } from 'express';
import { CurrentUser, CurrentWorkspace, Public, RequirePermission, SuperAdminOnly, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import type { Env } from '../config/env';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { StripeWebhookService } from './stripe-webhook.service';
import { hasActiveSubscription } from './stripe-sync';
import { StripeService } from './stripe.service';
import { upgradeDecision } from './templates';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
class UpgradeDto { @IsOptional() @Transform(trim) @IsString() @MaxLength(500) message?: string; }

/** bKash Send Money receipt: the payer's 11-digit number and the 10-character transaction id. */
class BkashDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '').replace(/^\+?88/, '') : value))
  @Matches(/^01[3-9]\d{8}$/, { message: 'Enter the bKash number you paid from, like 017XXXXXXXX' })
  payerNumber: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9]{8,12}$/, { message: 'Enter the Transaction ID (TrxID) from the bKash message, like 9AB1CD2EFG' })
  trxId: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) message?: string;
}

/** Where people pay for Pro by bKash Send Money, and how much. Public on purpose: it is shown on the pricing page. */
export function bkashInfo(env: NodeJS.ProcessEnv = process.env) {
  const number = (env.BKASH_NUMBER ?? '01770930936').replace(/\D/g, '').replace(/^880(?=1)/, '0').replace(/^88(?=01)/, '');
  const price = Number(env.PRO_PRICE_BDT ?? 499);
  return { number: /^01[3-9]\d{8}$/.test(number) ? number : null, priceBdt: Number.isFinite(price) && price > 0 ? Math.round(price) : 499, type: 'Personal (Send Money)' };
}
class RequestsQuery { @IsOptional() @IsIn(['PENDING', 'APPROVED', 'DECLINED']) status?: 'PENDING' | 'APPROVED' | 'DECLINED'; }

const userBrief = { select: { id: true, name: true, email: true } } as const;
const ALREADY_PENDING = 'An upgrade request is already pending for this workspace';

/** Tables that land in parallel modules. Missing table (or any error) → null, so usage still renders. */
const OPTIONAL_COUNTS = { cvs: 'Cv', applicationsPerMonth: 'Application', postsPerMonth: 'Post' } as const;

@Injectable()
export class BillingService {
  private log = new Logger('Billing');
  constructor(
    private prisma: PrismaService, private audit: AuditService, private mail: MailService,
    private config: ConfigService<Env, true>, private stripe: StripeService,
  ) {}

  private billingUrl(workspaceId: string) { return `${this.config.get('APP_URL', { infer: true })}/w/${workspaceId}/billing`; }

  async summary(workspaceId: string) {
    const [ws, pending] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId }, select: { plan: true, stripeCustomerId: true, subscriptionStatus: true, currentPeriodEnd: true },
      }),
      this.prisma.upgradeRequest.findFirst({ where: { workspaceId, status: 'PENDING' }, include: { requestedBy: userBrief } }),
    ]);
    // Readable by every member, so Stripe ids never leave the server; hasCustomer is all the UI needs.
    const stripe = { enabled: this.stripe.enabled, subscriptionStatus: ws.subscriptionStatus, currentPeriodEnd: ws.currentPeriodEnd, hasCustomer: !!ws.stripeCustomerId };
    return { plan: ws.plan, limits: PLAN_LIMITS[ws.plan], pending, stripe, bkash: bkashInfo() };
  }

  async checkout(actor: AuthUser, workspaceId: string) {
    if (!this.stripe.enabled) throw new BadRequestException('Online payment is not configured. Request an upgrade instead.');
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (ws.plan === 'PRO' && hasActiveSubscription(ws)) throw new ConflictException('This workspace already has an active Pro subscription');
    const url = this.billingUrl(workspaceId);
    const session = await this.stripe.createCheckout({
      mode: 'subscription',
      line_items: [{ price: this.config.get('STRIPE_PRICE_PRO', { infer: true }), quantity: 1 }],
      client_reference_id: workspaceId,
      metadata: { workspaceId },
      // Copied onto the subscription so subscription.* events can find the workspace even before checkout.completed.
      subscription_data: { metadata: { workspaceId } },
      ...(ws.stripeCustomerId ? { customer: ws.stripeCustomerId } : { customer_email: actor.email }),
      success_url: `${url}?checkout=success`,
      cancel_url: `${url}?checkout=cancelled`,
      allow_promotion_codes: true,
    });
    if (!session.url) throw new BadRequestException('Stripe did not return a checkout URL');
    await this.audit.record({ action: 'billing.checkout_started', actorId: actor.id, workspaceId, target: session.id });
    return { url: session.url };
  }

  async portal(actorId: string, workspaceId: string) {
    if (!this.stripe.enabled) throw new BadRequestException('Online payment is not configured');
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { stripeCustomerId: true } });
    if (!ws.stripeCustomerId) throw new BadRequestException('This workspace has no Stripe subscription yet');
    const session = await this.stripe.createPortal({ customer: ws.stripeCustomerId, return_url: this.billingUrl(workspaceId) });
    await this.audit.record({ action: 'billing.portal_opened', actorId, workspaceId });
    return { url: session.url };
  }

  private async countRaw(table: string, workspaceId: string, since?: Date): Promise<number | null> {
    try {
      // Table names come from the constant above, never from input.
      const where = since ? Prisma.sql`WHERE "workspaceId" = ${workspaceId} AND "createdAt" >= ${since}` : Prisma.sql`WHERE "workspaceId" = ${workspaceId}`;
      const [r] = await this.prisma.$queryRaw<{ c: bigint }[]>(Prisma.sql`SELECT count(*) AS c FROM ${Prisma.raw(`"${table}"`)} ${where}`);
      return Number(r.c);
    } catch {
      return null;
    }
  }

  async usage(workspaceId: string) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const [ws, members, connections, cvs, applicationsPerMonth, postsPerMonth] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } }),
      this.prisma.membership.count({ where: { workspaceId } }),
      this.prisma.connection.count({ where: { workspaceId } }),
      this.countRaw(OPTIONAL_COUNTS.cvs, workspaceId),
      this.countRaw(OPTIONAL_COUNTS.applicationsPerMonth, workspaceId, monthStart),
      this.countRaw(OPTIONAL_COUNTS.postsPerMonth, workspaceId, monthStart),
    ]);
    return { plan: ws.plan, limits: PLAN_LIMITS[ws.plan], usage: { members, cvs, applicationsPerMonth, postsPerMonth, connections } };
  }

  async requestUpgrade(actorId: string, workspaceId: string, message?: string) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (ws.plan === 'PRO') throw new BadRequestException('This workspace is already on Pro');
    // Serializable so two concurrent requests cannot both see "no pending" and both insert.
    const req = await this.prisma.$transaction(async (tx) => {
      if (await tx.upgradeRequest.findFirst({ where: { workspaceId, status: 'PENDING' } })) throw new ConflictException(ALREADY_PENDING);
      return tx.upgradeRequest.create({ data: { workspaceId, requestedById: actorId, plan: 'PRO', message: message || null } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034') throw new ConflictException(ALREADY_PENDING);
      throw e;
    });
    await this.audit.record({ action: 'billing.upgrade_requested', actorId, workspaceId, target: req.id, metadata: { plan: 'PRO' } });
    return req;
  }

  /**
   * Pro paid by bKash Send Money: the owner submits the number they paid from and the TrxID. Nothing changes until a super
   * admin matches it against the bKash account and approves. A TrxID can only ever be used once.
   */
  async requestBkash(actorId: string, workspaceId: string, dto: { payerNumber: string; trxId: string; message?: string }) {
    const info = bkashInfo();
    if (!info.number) throw new BadRequestException('bKash payment is not set up on this server');
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (ws.plan === 'PRO') throw new BadRequestException('This workspace is already on Pro');
    const req = await this.prisma.$transaction(async (tx) => {
      if (await tx.upgradeRequest.findFirst({ where: { workspaceId, status: 'PENDING' } })) throw new ConflictException(ALREADY_PENDING);
      if (await tx.upgradeRequest.findUnique({ where: { trxId: dto.trxId } })) throw new ConflictException('This Transaction ID was already submitted');
      return tx.upgradeRequest.create({
        data: { workspaceId, requestedById: actorId, plan: 'PRO', message: dto.message || null, paymentMethod: 'BKASH', payerNumber: dto.payerNumber, trxId: dto.trxId, amount: info.priceBdt },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034') throw new ConflictException(ALREADY_PENDING);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This Transaction ID was already submitted');
      throw e;
    });
    await this.audit.record({ action: 'billing.bkash_submitted', actorId, workspaceId, target: req.id, metadata: { plan: 'PRO', amount: info.priceBdt } });
    return req;
  }

  async cancelRequest(actorId: string, workspaceId: string) {
    const { count } = await this.prisma.upgradeRequest.deleteMany({ where: { workspaceId, status: 'PENDING' } });
    if (!count) throw new NotFoundException('No pending upgrade request');
    await this.audit.record({ action: 'billing.upgrade_cancelled', actorId, workspaceId });
  }

  async downgrade(actorId: string, workspaceId: string) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (ws.plan === 'FREE') throw new BadRequestException('This workspace is already on Free');
    // Otherwise the card keeps being charged for a Free workspace; the portal cancel flows back via webhook.
    if (hasActiveSubscription(ws)) throw new ConflictException('Cancel your subscription in the billing portal first');
    const updated = await this.prisma.workspace.update({ where: { id: workspaceId }, data: { plan: 'FREE' } });
    await this.audit.record({ action: 'billing.downgraded', actorId, workspaceId, metadata: { from: ws.plan as Plan, to: 'FREE' } });
    return { plan: updated.plan, limits: PLAN_LIMITS.FREE };
  }

  requests(status: 'PENDING' | 'APPROVED' | 'DECLINED' = 'PENDING') {
    return this.prisma.upgradeRequest.findMany({
      where: { status }, orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' }, take: 100,
      include: {
        requestedBy: userBrief, decidedBy: userBrief,
        workspace: { select: { id: true, name: true, slug: true, plan: true, subscriptionStatus: true, _count: { select: { memberships: true } } } },
      },
    });
  }

  async decide(actor: AuthUser, id: string, approve: boolean) {
    const status = approve ? 'APPROVED' : 'DECLINED';
    const req = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.upgradeRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status, decidedById: actor.id, decidedAt: new Date() } });
      if (!count) {
        if (!(await tx.upgradeRequest.findUnique({ where: { id } }))) throw new NotFoundException('Upgrade request not found');
        throw new ConflictException('This request was already decided');
      }
      const r = await tx.upgradeRequest.findUniqueOrThrow({ where: { id }, include: { requestedBy: true, workspace: true } });
      if (approve) await tx.workspace.update({ where: { id: r.workspaceId }, data: { plan: r.plan } });
      return r;
    });
    await this.audit.record({ action: `admin.upgrade_${approve ? 'approved' : 'declined'}`, actorId: actor.id, workspaceId: req.workspaceId, target: req.id, metadata: { plan: req.plan } });
    const url = this.billingUrl(req.workspaceId);
    await this.mail.send(req.requestedBy.email, upgradeDecision({ name: req.requestedBy.name, workspace: req.workspace.name, approved: approve, url }))
      .catch((e: Error) => this.log.error(`decision email for ${req.id} not queued: ${e.message}`));
    const { requestedBy, workspace, ...rest } = req;
    return { ...rest, workspace: { id: workspace.id, name: workspace.name, plan: approve ? req.plan : workspace.plan } };
  }
}

@Controller('workspaces/:workspaceId/billing')
export class BillingController {
  constructor(private billing: BillingService) {}

  @RequirePermission('workspace.read')
  @Get()
  summary(@CurrentWorkspace() w: WorkspaceCtx) { return this.billing.summary(w.id); }

  @RequirePermission('workspace.read')
  @Get('usage')
  usage(@CurrentWorkspace() w: WorkspaceCtx) { return this.billing.usage(w.id); }

  @RequirePermission('billing.manage')
  @Post('upgrade-requests')
  request(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: UpgradeDto) { return this.billing.requestUpgrade(u.id, w.id, dto.message); }

  @RequirePermission('billing.manage')
  @Post('bkash')
  bkash(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: BkashDto) { return this.billing.requestBkash(u.id, w.id, dto); }

  @RequirePermission('billing.manage')
  @HttpCode(204)
  @Post('upgrade-requests/cancel')
  cancel(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) { return this.billing.cancelRequest(u.id, w.id); }

  @RequirePermission('billing.manage')
  @HttpCode(200)
  @Post('checkout')
  checkout(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) { return this.billing.checkout(u, w.id); }

  @RequirePermission('billing.manage')
  @HttpCode(200)
  @Post('portal')
  portal(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) { return this.billing.portal(u.id, w.id); }

  @RequirePermission('billing.manage')
  @HttpCode(200)
  @Post('downgrade')
  downgrade(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) { return this.billing.downgrade(u.id, w.id); }
}

@SuperAdminOnly()
@Controller('admin/billing')
export class AdminBillingController {
  constructor(private billing: BillingService) {}

  @Get('requests') requests(@Query() q: RequestsQuery) { return this.billing.requests(q.status); }

  @HttpCode(200)
  @Post('requests/:id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.billing.decide(u, id, true); }

  @HttpCode(200)
  @Post('requests/:id/decline')
  decline(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.billing.decide(u, id, false); }
}

/** Public pricing for the landing page: plan limits and how to pay. */
@Controller('public')
export class PublicController {
  @Public()
  @Get('pricing')
  pricing() { return { plans: PLAN_LIMITS, bkash: bkashInfo() }; }
}

/** Authenticated by Stripe's signature over the raw body, not a session; CSRF middleware exempts exactly this path. */
@Controller('billing/stripe')
export class StripeWebhookController {
  constructor(private webhook: StripeWebhookService) {}

  @Public()
  @HttpCode(200)
  @Post('webhook')
  receive(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') sig?: string) { return this.webhook.handle(req.rawBody, sig); }
}

@Module({
  controllers: [BillingController, AdminBillingController, StripeWebhookController, PublicController],
  providers: [BillingService, StripeService, StripeWebhookService],
})
export class BillingModule {}
