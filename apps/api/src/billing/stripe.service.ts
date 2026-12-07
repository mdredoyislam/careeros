import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env } from '../config/env';

/**
 * Thin seam over the Stripe SDK so e2e tests swap in a fake. The client exists only when STRIPE_SECRET_KEY is set;
 * every other method is unreachable when `enabled` is false because callers check it first.
 */
@Injectable()
export class StripeService {
  private client: Stripe | null;
  readonly enabled: boolean;

  constructor(private config: ConfigService<Env, true>) {
    const key = config.get('STRIPE_SECRET_KEY', { infer: true });
    this.client = key ? new Stripe(key) : null;
    this.enabled = !!this.client;
  }

  private get stripe(): Stripe {
    if (!this.client) throw new Error('Stripe is not configured');
    return this.client;
  }

  createCheckout(params: Stripe.Checkout.SessionCreateParams) { return this.stripe.checkout.sessions.create(params); }

  createPortal(params: Stripe.BillingPortal.SessionCreateParams) { return this.stripe.billingPortal.sessions.create(params); }

  retrieveSubscription(id: string) { return this.stripe.subscriptions.retrieve(id); }

  /** Throws on a bad/missing signature or a stale timestamp (SDK default tolerance, 5 min). */
  constructEvent(rawBody: Buffer, signature: string): Stripe.Event {
    // Static webhooks work without a client, so verification doesn't depend on the API key.
    return Stripe.webhooks.constructEvent(rawBody, signature, this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true }));
  }
}
