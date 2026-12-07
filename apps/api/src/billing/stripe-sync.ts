// Pure Stripe → workspace mapping. No I/O, so the rules that decide who gets Pro are unit-tested directly.
import type { Plan } from '@careeros/shared';
import type Stripe from 'stripe';

/**
 * Plan a subscription status grants. null = leave the plan alone.
 * past_due keeps Pro while Stripe retries the card; `incomplete` is a checkout still awaiting payment (3DS etc.).
 */
export function planFor(status: string | null | undefined): Plan | null {
  switch (status) {
    case 'active': case 'trialing': case 'past_due': return 'PRO';
    case 'canceled': case 'unpaid': case 'incomplete_expired': case 'paused': return 'FREE';
    default: return null;
  }
}

/** A workspace is "subscribed" while it holds a subscription whose status still grants Pro. */
export const hasActiveSubscription = (ws: { stripeSubscriptionId: string | null; subscriptionStatus: string | null }) =>
  !!ws.stripeSubscriptionId && planFor(ws.subscriptionStatus) === 'PRO';

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === 'string' ? v : v?.id ?? null);

/** Period end lives on subscription items since API 2025-03-31; older payloads carry it on the subscription. */
export function periodEnd(sub: Stripe.Subscription): Date | null {
  const fromItems = (sub.items?.data ?? []).map((i) => i.current_period_end).filter((n): n is number => typeof n === 'number');
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  const secs = fromItems.length ? Math.max(...fromItems) : legacy;
  return typeof secs === 'number' ? new Date(secs * 1000) : null;
}

/** Fields to write on the workspace for a subscription snapshot. */
export function subscriptionUpdate(sub: Stripe.Subscription, currentPlan: Plan) {
  return { plan: planFor(sub.status) ?? currentPlan, subscriptionStatus: sub.status, currentPeriodEnd: periodEnd(sub) };
}

/** Which workspace a completed Checkout belongs to, and the ids to link. null when it isn't one of ours. */
export function checkoutRef(s: Stripe.Checkout.Session) {
  const workspaceId = s.client_reference_id || s.metadata?.workspaceId || null;
  const customerId = idOf(s.customer);
  const subscriptionId = idOf(s.subscription);
  if (s.mode !== 'subscription' || !workspaceId || !customerId || !subscriptionId) return null;
  return { workspaceId, customerId, subscriptionId };
}

export const subscriptionRef = (sub: Stripe.Subscription) => ({
  subscriptionId: sub.id, customerId: idOf(sub.customer), workspaceId: sub.metadata?.workspaceId || null,
});

/** Subscription an invoice belongs to (moved under `parent` in recent API versions). */
export function invoiceSubscriptionId(inv: Stripe.Invoice): string | null {
  const parent = idOf(inv.parent?.subscription_details?.subscription);
  return parent ?? idOf((inv as unknown as { subscription?: string | { id: string } | null }).subscription);
}
