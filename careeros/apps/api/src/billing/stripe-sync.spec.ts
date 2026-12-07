import type Stripe from 'stripe';
import { checkoutRef, hasActiveSubscription, invoiceSubscriptionId, periodEnd, planFor, subscriptionRef, subscriptionUpdate } from './stripe-sync';
import { paymentFailed, subscriptionChanged } from './templates';

const sub = (o: Partial<Stripe.Subscription> & Record<string, unknown>) =>
  ({ id: 'sub_1', customer: 'cus_1', status: 'active', metadata: {}, items: { data: [] }, ...o }) as unknown as Stripe.Subscription;

describe('planFor', () => {
  it.each(['active', 'trialing', 'past_due'])('%s keeps Pro', (s) => expect(planFor(s)).toBe('PRO'));
  it.each(['canceled', 'unpaid', 'incomplete_expired', 'paused'])('%s drops to Free', (s) => expect(planFor(s)).toBe('FREE'));
  it.each(['incomplete', 'something_new', null, undefined])('%s leaves the plan alone', (s) => expect(planFor(s)).toBeNull());
});

describe('hasActiveSubscription', () => {
  it('needs both a subscription id and a Pro-granting status', () => {
    expect(hasActiveSubscription({ stripeSubscriptionId: 'sub', subscriptionStatus: 'past_due' })).toBe(true);
    expect(hasActiveSubscription({ stripeSubscriptionId: 'sub', subscriptionStatus: 'canceled' })).toBe(false);
    expect(hasActiveSubscription({ stripeSubscriptionId: null, subscriptionStatus: 'active' })).toBe(false);
  });
});

describe('periodEnd', () => {
  it('reads item-level period end (current API) and takes the latest', () => {
    const s = sub({ items: { data: [{ current_period_end: 1_800_000_000 }, { current_period_end: 1_800_000_100 }] } as never });
    expect(periodEnd(s)?.getTime()).toBe(1_800_000_100_000);
  });
  it('falls back to the legacy subscription field', () => {
    expect(periodEnd(sub({ current_period_end: 1_700_000_000 }))?.getTime()).toBe(1_700_000_000_000);
    expect(periodEnd(sub({}))).toBeNull();
  });
});

describe('subscriptionUpdate', () => {
  it('maps status to plan and stores status + period end', () => {
    const s = sub({ status: 'active', items: { data: [{ current_period_end: 1_800_000_000 }] } as never });
    expect(subscriptionUpdate(s, 'FREE')).toEqual({ plan: 'PRO', subscriptionStatus: 'active', currentPeriodEnd: new Date(1_800_000_000_000) });
    expect(subscriptionUpdate(sub({ status: 'canceled' }), 'PRO').plan).toBe('FREE');
  });
  it('incomplete keeps whatever plan the workspace had', () => {
    expect(subscriptionUpdate(sub({ status: 'incomplete' }), 'PRO').plan).toBe('PRO');
    expect(subscriptionUpdate(sub({ status: 'incomplete' }), 'FREE').plan).toBe('FREE');
  });
});

describe('checkoutRef', () => {
  const session = (o: Record<string, unknown>) =>
    ({ mode: 'subscription', client_reference_id: 'ws_1', metadata: {}, customer: 'cus_1', subscription: 'sub_1', ...o }) as unknown as Stripe.Checkout.Session;
  it('prefers client_reference_id, falls back to metadata, accepts expanded objects', () => {
    expect(checkoutRef(session({}))).toEqual({ workspaceId: 'ws_1', customerId: 'cus_1', subscriptionId: 'sub_1' });
    expect(checkoutRef(session({ client_reference_id: null, metadata: { workspaceId: 'ws_2' }, customer: { id: 'cus_9' } }))?.workspaceId).toBe('ws_2');
    expect(checkoutRef(session({ customer: { id: 'cus_9' } }))?.customerId).toBe('cus_9');
  });
  it('ignores sessions that are not ours or not subscriptions', () => {
    expect(checkoutRef(session({ mode: 'payment' }))).toBeNull();
    expect(checkoutRef(session({ client_reference_id: null }))).toBeNull();
    expect(checkoutRef(session({ subscription: null }))).toBeNull();
  });
});

describe('subscriptionRef / invoiceSubscriptionId', () => {
  it('extracts ids from subscriptions and both invoice shapes', () => {
    expect(subscriptionRef(sub({ metadata: { workspaceId: 'ws_1' } }))).toEqual({ subscriptionId: 'sub_1', customerId: 'cus_1', workspaceId: 'ws_1' });
    expect(invoiceSubscriptionId({ parent: { subscription_details: { subscription: 'sub_new' } } } as unknown as Stripe.Invoice)).toBe('sub_new');
    expect(invoiceSubscriptionId({ parent: null, subscription: 'sub_old' } as unknown as Stripe.Invoice)).toBe('sub_old');
    expect(invoiceSubscriptionId({ parent: null } as unknown as Stripe.Invoice)).toBeNull();
  });
});

describe('subscription emails', () => {
  it('escape every user value', () => {
    for (const m of [
      subscriptionChanged({ name: '<b>Eve</b>', workspace: '<img src=x>', upgraded: true, url: 'https://a.test/"x' }),
      subscriptionChanged({ name: 'Eve', workspace: '<img src=x>', upgraded: false, url: 'u' }),
      paymentFailed({ name: '<b>Eve</b>', workspace: '<img src=x>', url: 'u' }),
    ]) {
      expect(m.html).not.toContain('<img src=x>');
      expect(m.html).not.toContain('<b>Eve</b>');
      expect(m.html).not.toContain('"x');
    }
  });
});
