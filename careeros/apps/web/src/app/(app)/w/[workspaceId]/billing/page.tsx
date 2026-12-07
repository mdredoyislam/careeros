'use client';

import { can } from '@careeros/shared';
import { Clock, Sparkles } from 'lucide-react';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { BkashCard, formatBdt, type BkashInfo } from '@/components/billing/bkash';
import { isSubscribed, RenewalLine, StripeActions, SubscriptionBadge, useCheckoutReturn, type StripeSummary } from '@/components/billing/subscription';
import { PlanComparison } from '@/components/connections/plan-comparison';
import type { Usage } from '@/components/connections/platforms';
import { UsageMeters } from '@/components/connections/usage-meters';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Badge, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Label, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession, useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

interface Summary {
  plan: 'FREE' | 'PRO';
  pending: { id: string; createdAt: string; message: string | null; requestedBy: { name: string }; paymentMethod?: string | null; trxId?: string | null; amount?: number | null } | null;
  stripe?: StripeSummary;
  bkash?: BkashInfo;
}

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

export default function BillingPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const { refresh } = useSession();
  const summary = useSWR<Summary>(`/workspaces/${workspaceId}/billing`);
  const usage = useSWR<Usage>(`/workspaces/${workspaceId}/billing/usage`);
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const isOwner = !!ws && can(ws.role, 'billing.manage');
  const plan = summary.data?.plan ?? ws?.plan;
  const pending = summary.data?.pending;
  const stripe = summary.data?.stripe;
  const card = !!stripe?.enabled;
  const subscribed = isSubscribed(stripe);
  useCheckoutReturn(() => summary.mutate(), () => { usage.mutate(); refresh(); });

  /** Checkout and portal both hand back a Stripe-hosted URL; leave the app for it. */
  async function goStripe(path: 'checkout' | 'portal') {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`/workspaces/${workspaceId}/billing/${path}`, { method: 'POST' });
      window.location.href = url;
    } catch (err) { fail(err); setBusy(false); }
  }

  async function request(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const message = (new FormData(e.currentTarget).get('message') as string).trim();
      await api(`/workspaces/${workspaceId}/billing/upgrade-requests`, { method: 'POST', body: message ? { message } : {} });
      toast.success('Upgrade requested. We’ll email you when it’s decided.');
      setAsking(false);
      summary.mutate();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function cancel() {
    try {
      await api(`/workspaces/${workspaceId}/billing/upgrade-requests/cancel`, { method: 'POST' });
      toast.success('Request withdrawn');
      summary.mutate();
    } catch (err) { fail(err); }
  }

  async function downgrade() {
    if (!confirm('Move this workspace to Free? Free limits apply immediately; nothing is deleted.')) return;
    try {
      await api(`/workspaces/${workspaceId}/billing/downgrade`, { method: 'POST' });
      toast.success('Workspace moved to Free');
      await Promise.all([summary.mutate(), usage.mutate(), refresh()]);
    } catch (err) { fail(err); }
  }

  return (
    <>
      <PageHeader title="Billing" description="Your plan, its limits and what you’ve used." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Plan</CardTitle>
              {plan && <Badge tone={plan === 'PRO' ? 'brand' : 'outline'}>{plan === 'PRO' ? 'Pro' : 'Free'}</Badge>}
              {stripe?.subscriptionStatus && <SubscriptionBadge status={stripe.subscriptionStatus} />}
              {pending && <Badge tone="warning"><Clock className="size-3" /> Upgrade pending</Badge>}
            </div>
            <CardDescription>
              {card ? 'Pay by card for instant Pro, pay with bKash, or ask the CareerOS team to review an upgrade.' : 'Pay with bKash below, or ask the CareerOS team to review an upgrade.'}
            </CardDescription>
            {stripe && <RenewalLine stripe={stripe} />}
          </CardHeader>
          <CardContent>{plan ? <PlanComparison current={plan} /> : <Skeleton className="h-56" />}</CardContent>
          {isOwner && plan && (
            <CardFooter className="flex-wrap gap-2">
              {card && stripe && (
                <StripeActions plan={plan} stripe={stripe} pending={!!pending} busy={busy}
                  onCheckout={() => goStripe('checkout')} onPortal={() => goStripe('portal')} onRequest={() => setAsking(true)} />
              )}
              {!card && plan === 'FREE' && !pending && <Button onClick={() => setAsking(true)}><Sparkles /> Request Pro</Button>}
              {plan === 'FREE' && pending && (
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                    {pending.paymentMethod === 'BKASH'
                      ? <>bKash payment{pending.amount ? ` of ${formatBdt(pending.amount)}` : ''} (TrxID <span className="font-mono">{pending.trxId}</span>) submitted {timeAgo(pending.createdAt)}. It is being verified.</>
                      : <>Requested {timeAgo(pending.createdAt)} by {pending.requestedBy.name}.</>}
                  </p>
                  <Button variant="outline" size="sm" onClick={cancel}>Withdraw request</Button>
                </div>
              )}
              {/* A paid subscription is cancelled in the portal; the webhook then moves the plan to Free. */}
              {plan === 'PRO' && !subscribed && <Button variant="outline" onClick={downgrade}>Downgrade to Free</Button>}
            </CardFooter>
          )}
          {!isOwner && ws && <CardFooter><p className="text-sm text-muted-foreground">Only the workspace owner can change the plan.</p></CardFooter>}
        </Card>

        {plan === 'FREE' && summary.data?.bkash && (
          <div className="min-w-0 lg:col-span-2">
            <BkashCard workspaceId={workspaceId} info={summary.data.bkash} canPay={isOwner} pending={!!pending} onSubmitted={() => summary.mutate()} />
          </div>
        )}

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Usage</CardTitle>
            <CardDescription>Monthly counts reset on the 1st (UTC).</CardDescription>
          </CardHeader>
          <CardContent>{usage.data ? <UsageMeters data={usage.data} /> : <Skeleton className="h-56" />}</CardContent>
        </Card>
      </div>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent title="Request Pro" description="A CareerOS admin reviews each request. You’ll get an email with the decision.">
          <form onSubmit={request} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="upg-msg">Anything we should know? <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <textarea
                id="upg-msg" name="message" rows={3} maxLength={500}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
                placeholder="e.g. We’re a team of 6 applying to 50+ roles a month"
              />
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}><Sparkles /> Send request</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
