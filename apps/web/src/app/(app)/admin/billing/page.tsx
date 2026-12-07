'use client';

import { Check, Inbox, X } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { SubscriptionBadge } from '@/components/billing/subscription';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { timeAgo } from '@/lib/utils';

type Status = 'PENDING' | 'APPROVED' | 'DECLINED';
interface Brief { id: string; name: string; email: string }
interface UpgradeRow {
  id: string; status: Status; message: string | null; createdAt: string; decidedAt: string | null;
  paymentMethod?: string | null; payerNumber?: string | null; trxId?: string | null; amount?: number | null;
  requestedBy: Brief; decidedBy: Brief | null;
  workspace: { id: string; name: string; slug: string; plan: 'FREE' | 'PRO'; subscriptionStatus?: string | null; _count: { memberships: number } };
}

const TABS: { v: Status; label: string }[] = [{ v: 'PENDING', label: 'Pending' }, { v: 'APPROVED', label: 'Approved' }, { v: 'DECLINED', label: 'Declined' }];

export default function AdminBilling() {
  const [status, setStatus] = React.useState<Status>('PENDING');
  const { data, isLoading, mutate } = useSWR<UpgradeRow[]>(`/admin/billing/requests?status=${status}`);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function decide(r: UpgradeRow, approve: boolean) {
    if (!approve && !confirm(`Decline the Pro upgrade for ${r.workspace.name}?`)) return;
    // A bKash request is only as good as the payment behind it: the admin checks the bKash app first.
    if (approve && r.paymentMethod === 'BKASH' && !confirm(`Did TrxID ${r.trxId} for ৳${r.amount ?? '?'} from ${r.payerNumber} arrive in your bKash account? Approve only after checking.`)) return;
    setBusy(r.id);
    try {
      await api(`/admin/billing/requests/${r.id}/${approve ? 'approve' : 'decline'}`, { method: 'POST' });
      toast.success(`${r.workspace.name} ${approve ? 'moved to Pro' : 'request declined'}. ${r.requestedBy.name} was emailed.`);
      mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Billing" description="Upgrade requests and bKash payments. Check each bKash TrxID in your bKash app before approving." />
      <div role="tablist" className="mb-4 inline-flex rounded-lg border bg-card p-1 text-sm">
        {TABS.map((t) => (
          <button
            key={t.v} role="tab" aria-selected={status === t.v} onClick={() => setStatus(t.v)}
            className={`rounded-md px-3 py-1 transition ${status === t.v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          {isLoading && <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>}
          {data && !data.length && (
            <div className="flex flex-col items-center gap-2 py-14 text-center text-sm text-muted-foreground">
              <Inbox className="size-8" /> No {status.toLowerCase()} requests.
            </div>
          )}
          <ul className="divide-y">
            {data?.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{r.workspace.name}</p>
                    <Badge tone={r.workspace.plan === 'PRO' ? 'brand' : 'outline'}>{r.workspace.plan === 'PRO' ? 'Pro' : 'Free'}</Badge>
                    {r.workspace.subscriptionStatus && <SubscriptionBadge status={r.workspace.subscriptionStatus} />}
                    <span className="text-xs text-muted-foreground tabular">{r.workspace._count.memberships} members</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {r.requestedBy.name} · {r.requestedBy.email} · {timeAgo(r.createdAt)}
                  </p>
                  {r.paymentMethod === 'BKASH' && (
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <Badge tone="brand">bKash</Badge>
                      {r.amount != null && <span className="tabular">৳{r.amount}</span>}
                      <span className="text-muted-foreground">from <span className="font-mono text-foreground tabular">{r.payerNumber}</span></span>
                      <span className="text-muted-foreground">TrxID <span className="font-mono text-foreground">{r.trxId}</span></span>
                    </p>
                  )}
                  {r.message && <p className="mt-1.5 line-clamp-3 text-sm break-words">“{r.message}”</p>}
                  {r.decidedBy && r.decidedAt && <p className="mt-1 text-xs text-muted-foreground">{r.status === 'APPROVED' ? 'Approved' : 'Declined'} by {r.decidedBy.name} {timeAgo(r.decidedAt)}</p>}
                </div>
                {r.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={busy === r.id} onClick={() => decide(r, false)}><X /> Decline</Button>
                    <Button size="sm" className="flex-1 sm:flex-none" disabled={busy === r.id} onClick={() => decide(r, true)}><Check /> Approve</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
