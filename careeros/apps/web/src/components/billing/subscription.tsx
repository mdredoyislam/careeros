'use client';

import { CalendarClock, CreditCard, ExternalLink, Sparkles } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';

export interface StripeSummary { enabled: boolean; subscriptionStatus: string | null; currentPeriodEnd: string | null; hasCustomer: boolean }

type Tone = 'success' | 'warning' | 'danger' | 'outline';
const STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  trialing: { label: 'Trial', tone: 'success' },
  past_due: { label: 'Payment due', tone: 'warning' },
  incomplete: { label: 'Awaiting payment', tone: 'warning' },
  unpaid: { label: 'Unpaid', tone: 'danger' },
  canceled: { label: 'Cancelled', tone: 'outline' },
  incomplete_expired: { label: 'Expired', tone: 'outline' },
  paused: { label: 'Paused', tone: 'outline' },
};
export const statusMeta = (s: string) => STATUS[s] ?? { label: s.replace(/_/g, ' '), tone: 'outline' as Tone };

/** Mirrors the API's planFor: these statuses still hold Pro, so the portal (not "downgrade") is the way out. */
export const isSubscribed = (s: StripeSummary | undefined) => !!s?.subscriptionStatus && ['active', 'trialing', 'past_due'].includes(s.subscriptionStatus);

export function SubscriptionBadge({ status }: { status: string }) {
  const m = statusMeta(status);
  return <Badge tone={m.tone}><CreditCard className="size-3" /> {m.label}</Badge>;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** One line under the plan: when the card is charged next, or until when Pro runs. */
export function RenewalLine({ stripe }: { stripe: StripeSummary }) {
  if (!stripe.currentPeriodEnd || !stripe.subscriptionStatus) return null;
  const s = stripe.subscriptionStatus;
  const label = s === 'canceled' ? 'Ended' : s === 'past_due' ? 'Retrying payment · period ends' : s === 'trialing' ? 'Trial ends' : 'Renews';
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
      <CalendarClock className="size-4 shrink-0" />
      <span className="truncate">{label} <time dateTime={stripe.currentPeriodEnd} className="font-medium text-foreground tabular">{fmtDate(stripe.currentPeriodEnd)}</time></span>
    </p>
  );
}

/**
 * Owner actions when card payment is on. "Upgrade with card" is primary, the manual request secondary;
 * once subscribed, everything (cancel, card, invoices) lives in Stripe's portal.
 */
export function StripeActions(p: {
  plan: 'FREE' | 'PRO'; stripe: StripeSummary; pending: boolean; busy: boolean;
  onCheckout: () => void; onPortal: () => void; onRequest: () => void;
}) {
  const subscribed = isSubscribed(p.stripe);
  return (
    <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {p.plan === 'FREE' && (
        <Button onClick={p.onCheckout} disabled={p.busy} className="w-full sm:w-auto"><CreditCard /> Upgrade with card</Button>
      )}
      {p.plan === 'FREE' && !p.pending && (
        <Button variant="outline" onClick={p.onRequest} className="w-full sm:w-auto"><Sparkles /> Request upgrade</Button>
      )}
      {p.stripe.hasCustomer && (
        <Button variant={subscribed ? 'default' : 'outline'} onClick={p.onPortal} disabled={p.busy} className="w-full sm:w-auto">
          <ExternalLink /> Manage subscription
        </Button>
      )}
    </div>
  );
}

/** Re-checks `load` until `done` or tries run out. The webhook can land a few seconds after Stripe redirects back. */
export async function pollUntil<T>(load: () => Promise<T | undefined>, done: (v: T) => boolean, tries = 6, everyMs = 2000): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    const v = await load();
    if (v !== undefined && done(v)) return true;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, everyMs));
  }
  return false;
}

/**
 * Handles the ?checkout=success|cancelled return from Stripe once: toast, strip the param, and on success
 * poll until the plan flips to Pro.
 */
export function useCheckoutReturn(reload: () => Promise<{ plan: string } | undefined>, onPro?: () => void) {
  const ran = React.useRef(false);
  React.useEffect(() => {
    if (ran.current || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const result = url.searchParams.get('checkout');
    if (result !== 'success' && result !== 'cancelled') return;
    ran.current = true;
    url.searchParams.delete('checkout');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (result === 'cancelled') { toast.info('Checkout cancelled. You weren’t charged.'); return; }
    toast.success('Payment received. Activating Pro…');
    pollUntil(reload, (s) => s.plan === 'PRO').then((ok) => {
      if (ok) { toast.success('Your workspace is now on Pro'); onPro?.(); }
      else toast.warning('Payment went through; Pro will switch on in a moment. Refresh if it doesn’t.');
    });
    // Runs once per page load; reload/onPro identity changes must not re-trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
