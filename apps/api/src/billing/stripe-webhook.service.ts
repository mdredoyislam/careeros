import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Plan } from '@careeros/shared';
import { Prisma, type Workspace } from '@prisma/client';
import type Stripe from 'stripe';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { StripeService } from './stripe.service';
import { checkoutRef, hasActiveSubscription, invoiceSubscriptionId, subscriptionRef, subscriptionUpdate } from './stripe-sync';
import { paymentFailed, subscriptionChanged } from './templates';

/**
 * Stripe → workspace mirror. The webhook is the only writer of the stripe* columns.
 * Each event id is processed once (StripeEvent row); a failure deletes the row so Stripe's retry runs it again.
 */
@Injectable()
export class StripeWebhookService {
  private log = new Logger('StripeWebhook');
  constructor(
    private prisma: PrismaService, private stripe: StripeService, private audit: AuditService,
    private mail: MailService, private config: ConfigService<Env, true>,
  ) {}

  async handle(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!this.stripe.enabled) throw new BadRequestException('Stripe is not configured');
    if (!rawBody?.length || !signature) throw new BadRequestException('Missing Stripe signature');
    let event: Stripe.Event;
    try {
      event = this.stripe.constructEvent(rawBody, signature);
    } catch {
      // Deliberately no detail: never echo or log the header, secret or body.
      throw new BadRequestException('Invalid Stripe signature');
    }

    try {
      await this.prisma.stripeEvent.create({ data: { id: event.id, type: event.type } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { received: true, duplicate: true };
      throw e;
    }

    try {
      await this.dispatch(event);
    } catch (e) {
      this.log.error(`event ${event.id} (${event.type}) failed: ${(e as Error).message}`);
      await this.prisma.stripeEvent.delete({ where: { id: event.id } }).catch(() => undefined);
      throw e;
    }
    return { received: true };
  }

  private async dispatch(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed': return this.onCheckout(event.data.object, event.id);
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': return this.onSubscription(event.data.object, event.id);
      case 'invoice.payment_failed': return this.onPaymentFailed(event.data.object);
      default: return; // Subscribed to more than we need, or a new type: acknowledge so Stripe stops retrying.
    }
  }

  private async onCheckout(session: Stripe.Checkout.Session, eventId: string) {
    const ref = checkoutRef(session);
    if (!ref) return;
    const ws = await this.prisma.workspace.findUnique({ where: { id: ref.workspaceId } });
    if (!ws) return this.log.warn(`checkout for unknown workspace (event ${eventId})`);
    const linked = await this.prisma.workspace.update({
      where: { id: ws.id }, data: { stripeCustomerId: ref.customerId, stripeSubscriptionId: ref.subscriptionId },
    });
    // The session only says "paid"; the subscription is the source of truth for status and period.
    await this.sync(linked, await this.stripe.retrieveSubscription(ref.subscriptionId), eventId);
  }

  private async onSubscription(sub: Stripe.Subscription, eventId: string) {
    const ref = subscriptionRef(sub);
    const ws = await this.prisma.workspace.findUnique({ where: { stripeSubscriptionId: ref.subscriptionId } });
    if (ws) {
      // canceled is terminal in Stripe; a late out-of-order snapshot of the same sub must not resurrect it.
      if (ws.subscriptionStatus === 'canceled' && sub.status !== 'canceled') return;
      return this.sync(ws, sub, eventId);
    }
    if (!ref.workspaceId) return;
    // subscription.created can beat checkout.session.completed. Trust our own metadata only when the workspace has no
    // live subscription and the customer matches (or none yet), so a foreign or stale sub can't take it over.
    const cand = await this.prisma.workspace.findUnique({ where: { id: ref.workspaceId } });
    if (!cand || hasActiveSubscription(cand) || (cand.stripeCustomerId && cand.stripeCustomerId !== ref.customerId)) return;
    const linked = await this.prisma.workspace.update({
      where: { id: cand.id }, data: { stripeSubscriptionId: ref.subscriptionId, stripeCustomerId: ref.customerId },
    });
    await this.sync(linked, sub, eventId);
  }

  private async onPaymentFailed(inv: Stripe.Invoice) {
    const subId = invoiceSubscriptionId(inv);
    const ws = subId ? await this.prisma.workspace.findUnique({ where: { stripeSubscriptionId: subId } }) : null;
    if (!ws) return;
    await this.emailOwners(ws, (o) => paymentFailed({ name: o.name, workspace: ws.name, url: this.billingUrl(ws.id) }));
  }

  private async sync(ws: Workspace, sub: Stripe.Subscription, eventId: string) {
    const data = subscriptionUpdate(sub, ws.plan as Plan);
    await this.prisma.workspace.update({ where: { id: ws.id }, data });
    await this.audit.record({
      action: 'billing.subscription_synced', actorId: null, workspaceId: ws.id,
      metadata: { status: data.subscriptionStatus, plan: data.plan, eventId },
    });
    if (data.plan !== ws.plan) {
      const upgraded = data.plan === 'PRO';
      await this.emailOwners(ws, (o) => subscriptionChanged({ name: o.name, workspace: ws.name, upgraded, url: this.billingUrl(ws.id) }));
    }
  }

  private billingUrl(id: string) { return `${this.config.get('APP_URL', { infer: true })}/w/${id}/billing`; }

  private async emailOwners(ws: Workspace, render: (o: { name: string }) => Parameters<MailService['send']>[1]) {
    const owners = await this.prisma.membership.findMany({ where: { workspaceId: ws.id, role: 'OWNER' }, include: { user: true } });
    await Promise.all(owners.map(({ user }) => this.mail.send(user.email, render(user))
      .catch((e: Error) => this.log.error(`billing email for ${ws.id} not queued: ${e.message}`))));
  }
}
