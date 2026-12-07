// Stripe billing e2e. Boots its own app with Stripe "on" (env set before AppModule loads, restored after) and a fake
// StripeService for outbound calls. Webhooks are signed for real with a test secret, so constructEvent is exercised.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Stripe from 'stripe';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service';

// helpers.ts imports AppModule at load time, which would read config before our env is set, so its bits are inlined.
const H = { 'X-Requested-With': 'careeros' };
async function signup(app: INestApplication, name: string, email: string) {
  const a = request.agent(app.getHttpServer());
  const res = await a.post('/api/auth/register').set(H).send({ name, email, password: 'Str0ng-Passw0rd' }).expect(201);
  return { a, ws: res.body.workspaces[0].id as string };
}
async function addMember(prisma: PrismaService, workspaceId: string, email: string, role: 'ADMIN' | 'MEMBER') {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await prisma.membership.create({ data: { userId: user.id, workspaceId, role } });
}

const SECRET = 'whsec_test_careeros_e2e_secret';
const STRIPE_ENV = { STRIPE_SECRET_KEY: 'sk_test_e2e_not_real', STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_PRICE_PRO: 'price_test_pro' };
const saved: Record<string, string | undefined> = {};

const fake = {
  enabled: true,
  createCheckout: jest.fn(async (p: Stripe.Checkout.SessionCreateParams) => ({ id: 'cs_test_1', url: `https://checkout.stripe.test/${p.client_reference_id}` })),
  createPortal: jest.fn(async (_p: Stripe.BillingPortal.SessionCreateParams) => ({ url: 'https://billing.stripe.test/p/1' })),
  retrieveSubscription: jest.fn(),
  constructEvent: (raw: Buffer, sig: string) => Stripe.webhooks.constructEvent(raw, sig, SECRET),
};

let app: INestApplication;
let prisma: PrismaService;
let owner: Awaited<ReturnType<typeof signup>>;
let admin: Awaited<ReturnType<typeof signup>>;
let member: Awaited<ReturnType<typeof signup>>;

beforeAll(async () => {
  for (const [k, v] of Object.entries({ ...STRIPE_ENV, RATE_LIMIT_PER_MIN: '10000', RATE_LIMIT_SCALE: '100' })) { saved[k] = process.env[k]; process.env[k] = v; }
  // Loaded after the env is set: ConfigModule.forRoot reads env when app.module is first required.
  const { AppModule } = await import('../src/app.module');
  const { configureApp } = await import('../src/main');
  const { PrismaService: P } = await import('../src/prisma/prisma.service');
  const { StripeService: S } = await import('../src/billing/stripe.service');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(S).useValue(fake).compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(P);
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace","StripeEvent" CASCADE');
  owner = await signup(app, 'Pay Owner', 'pay-owner@pay.test');
  admin = await signup(app, 'Pay Admin', 'pay-admin@pay.test');
  member = await signup(app, 'Pay Member', 'pay-member@pay.test');
  await addMember(prisma, owner.ws, 'pay-admin@pay.test', 'ADMIN');
  await addMember(prisma, owner.ws, 'pay-member@pay.test', 'MEMBER');
});

afterAll(async () => {
  await app?.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

const billing = (ws = owner.ws) => `/api/workspaces/${ws}/billing`;
const ws = () => prisma.workspace.findUniqueOrThrow({ where: { id: owner.ws } });
const PERIOD_END = 1_900_000_000;

let seq = 0;
function event(type: string, object: Record<string, unknown>, id = `evt_test_${++seq}`) {
  return { id, object: 'event', type, api_version: '2026-02-27', created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 0, request: null, data: { object } };
}
function subscription(status: string, o: Record<string, unknown> = {}) {
  return { id: 'sub_test_1', object: 'subscription', customer: 'cus_test_1', status, metadata: { workspaceId: owner.ws }, items: { data: [{ current_period_end: PERIOD_END }] }, ...o };
}
function post(evt: object, sig?: string) {
  const payload = JSON.stringify(evt);
  return request(app.getHttpServer()).post('/api/billing/stripe/webhook')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', sig ?? Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }))
    .send(payload);
}

describe('checkout', () => {
  it('owner gets a Checkout URL built from the workspace', async () => {
    const res = await owner.a.post(`${billing()}/checkout`).set(H).expect(200);
    expect(res.body).toEqual({ url: `https://checkout.stripe.test/${owner.ws}` });
    const p = fake.createCheckout.mock.calls[0][0];
    expect(p).toMatchObject({
      mode: 'subscription', line_items: [{ price: 'price_test_pro', quantity: 1 }], client_reference_id: owner.ws,
      metadata: { workspaceId: owner.ws }, subscription_data: { metadata: { workspaceId: owner.ws } },
      customer_email: 'pay-owner@pay.test', allow_promotion_codes: true,
    });
    expect(p.customer).toBeUndefined();
    expect(p.success_url).toMatch(new RegExp(`/w/${owner.ws}/billing\\?checkout=success$`));
    expect(p.cancel_url).toMatch(/\?checkout=cancelled$/);
    expect(await prisma.auditLog.count({ where: { action: 'billing.checkout_started', workspaceId: owner.ws } })).toBe(1);
  });

  it('admins and members get 403', async () => {
    await admin.a.post(`${billing()}/checkout`).set(H).expect(403);
    await member.a.post(`${billing()}/checkout`).set(H).expect(403);
  });

  it('400s with a pointer to the manual flow when Stripe is off', async () => {
    fake.enabled = false;
    try {
      const res = await owner.a.post(`${billing()}/checkout`).set(H).expect(400);
      expect(res.body.message).toBe('Online payment is not configured. Request an upgrade instead.');
      expect((await owner.a.get(billing()).expect(200)).body.stripe.enabled).toBe(false);
    } finally { fake.enabled = true; }
  });

  it('portal needs a Stripe customer', async () => {
    await owner.a.post(`${billing()}/portal`).set(H).expect(400);
    await member.a.post(`${billing()}/portal`).set(H).expect(403);
  });
});

describe('webhook', () => {
  it('rejects a bad or missing signature and changes nothing', async () => {
    const evt = event('customer.subscription.updated', subscription('active'));
    await post(evt, 't=1,v1=deadbeef').expect(400);
    await request(app.getHttpServer()).post('/api/billing/stripe/webhook').set('Content-Type', 'application/json').send(JSON.stringify(evt)).expect(400);
    // Signed with the wrong secret.
    await post(evt, Stripe.webhooks.generateTestHeaderString({ payload: JSON.stringify(evt), secret: 'whsec_other' })).expect(400);
    expect(await prisma.stripeEvent.count()).toBe(0);
    expect((await ws()).plan).toBe('FREE');
  });

  it('checkout.session.completed links the customer and syncs the subscription to Pro', async () => {
    fake.retrieveSubscription.mockResolvedValueOnce(subscription('active'));
    const evt = event('checkout.session.completed', {
      id: 'cs_test_1', object: 'checkout.session', mode: 'subscription', client_reference_id: owner.ws,
      metadata: { workspaceId: owner.ws }, customer: 'cus_test_1', subscription: 'sub_test_1',
    }, 'evt_checkout_1');
    expect((await post(evt).expect(200)).body).toEqual({ received: true });
    expect(fake.retrieveSubscription).toHaveBeenCalledWith('sub_test_1');
    expect(await ws()).toMatchObject({
      plan: 'PRO', stripeCustomerId: 'cus_test_1', stripeSubscriptionId: 'sub_test_1', subscriptionStatus: 'active', currentPeriodEnd: new Date(PERIOD_END * 1000),
    });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'billing.subscription_synced', workspaceId: owner.ws } });
    expect(audit.actorId).toBeNull();
    expect(audit.metadata).toEqual({ status: 'active', plan: 'PRO', eventId: 'evt_checkout_1' });
  });

  it('subscription.updated(active) keeps Pro and a replayed event id is a no-op', async () => {
    const evt = event('customer.subscription.updated', subscription('active'), 'evt_dup_1');
    await post(evt).expect(200);
    expect((await ws()).plan).toBe('PRO');
    // Same id, different body: must be ignored entirely.
    const replay = event('customer.subscription.updated', subscription('canceled'), 'evt_dup_1');
    expect((await post(replay).expect(200)).body).toEqual({ received: true, duplicate: true });
    expect(await ws()).toMatchObject({ plan: 'PRO', subscriptionStatus: 'active' });
  });

  it('ignores unknown event types with 200', async () => {
    expect((await post(event('charge.refunded', { id: 'ch_1', object: 'charge' })).expect(200)).body).toEqual({ received: true });
  });

  it('past_due keeps Pro while Stripe retries', async () => {
    await post(event('customer.subscription.updated', subscription('past_due'))).expect(200);
    expect(await ws()).toMatchObject({ plan: 'PRO', subscriptionStatus: 'past_due' });
    await post(event('invoice.payment_failed', { id: 'in_1', object: 'invoice', customer: 'cus_test_1', parent: { subscription_details: { subscription: 'sub_test_1' } } })).expect(200);
    await post(event('customer.subscription.updated', subscription('active'))).expect(200);
  });

  it('checkout and portal respect the live subscription', async () => {
    await owner.a.post(`${billing()}/checkout`).set(H).expect(409);
    expect((await owner.a.post(`${billing()}/portal`).set(H).expect(200)).body).toEqual({ url: 'https://billing.stripe.test/p/1' });
    expect(fake.createPortal).toHaveBeenLastCalledWith({ customer: 'cus_test_1', return_url: expect.stringMatching(new RegExp(`/w/${owner.ws}/billing$`)) });
  });

  it('blocks self-downgrade while subscribed', async () => {
    const res = await owner.a.post(`${billing()}/downgrade`).set(H).expect(409);
    expect(res.body.message).toBe('Cancel your subscription in the billing portal first');
    expect((await ws()).plan).toBe('PRO');
  });

  it('never exposes Stripe ids, only hasCustomer', async () => {
    for (const who of [member, admin, owner]) {
      const res = await who.a.get(billing()).expect(200);
      expect(res.body.stripe).toEqual({ enabled: true, subscriptionStatus: 'active', currentPeriodEnd: new Date(PERIOD_END * 1000).toISOString(), hasCustomer: true });
      expect(JSON.stringify(res.body)).not.toMatch(/cus_test|sub_test/);
    }
  });

  it('subscription.deleted moves the workspace to Free; a late update cannot revive it', async () => {
    await post(event('customer.subscription.deleted', subscription('canceled'))).expect(200);
    expect(await ws()).toMatchObject({ plan: 'FREE', subscriptionStatus: 'canceled' });
    await post(event('customer.subscription.updated', subscription('active'))).expect(200);
    expect((await ws()).plan).toBe('FREE');
  });

  it('a new checkout after cancelling reuses the Stripe customer', async () => {
    fake.createCheckout.mockClear();
    await owner.a.post(`${billing()}/checkout`).set(H).expect(200);
    const p = fake.createCheckout.mock.calls[0][0];
    expect(p.customer).toBe('cus_test_1');
    expect(p.customer_email).toBeUndefined();
  });

  it('subscription.created before checkout.completed links via metadata, and only for a matching customer', async () => {
    const other = await signup(app, 'Pay Two', 'pay-two@pay.test');
    const sub2 = { id: 'sub_test_2', customer: 'cus_test_2', metadata: { workspaceId: other.ws } };
    await post(event('customer.subscription.created', subscription('active', sub2))).expect(200);
    expect(await prisma.workspace.findUniqueOrThrow({ where: { id: other.ws } })).toMatchObject({ plan: 'PRO', stripeSubscriptionId: 'sub_test_2', stripeCustomerId: 'cus_test_2' });
    // Metadata pointing at a workspace already tied to another customer is ignored.
    await post(event('customer.subscription.created', subscription('active', { id: 'sub_test_3', customer: 'cus_evil', metadata: { workspaceId: owner.ws } }))).expect(200);
    expect(await ws()).toMatchObject({ plan: 'FREE', stripeCustomerId: 'cus_test_1' });
  });
});
