'use client';

import type { AdminStats } from '@careeros/shared';
import { Activity, Bot, BriefcaseBusiness, Building2, Crown, Loader2, Send, UserCheck, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { SignupsChart } from '@/components/signups-chart';
import { StatCard } from '@/components/stat-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

type Counts = Record<'waiting' | 'active' | 'completed' | 'failed' | 'delayed', number>;
interface Health { status: string; db: string; redis: string }

function Dot({ ok }: { ok: boolean }) {
  return <span className={`inline-block size-2 rounded-full ${ok ? 'bg-success' : 'bg-destructive'}`} aria-hidden />;
}

const SOURCE_LABEL: Record<string, string> = {
  BDJOBS: 'bdjobs', LINKEDIN: 'LinkedIn', FACEBOOK: 'Facebook', X: 'X', EMAIL_ALERTS: 'Email alerts', GMAIL_ALERTS: 'Gmail alerts', REMOTEOK: 'Remote OK', RSS: 'RSS',
};
const sourceLabel = (k: string) => SOURCE_LABEL[k] ?? k.charAt(0) + k.slice(1).toLowerCase();

/** One series, so bars in a single hue; the count is printed beside each so nothing rests on bar length alone. */
function LeadsBySource({ rows }: { rows: { source: string; count: number }[] }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-2" aria-label="Leads by source">
      {rows.map((r) => (
        <li key={r.source} className="grid grid-cols-[7rem_1fr_3.5rem] items-center gap-3 text-sm">
          <span className="truncate">{sourceLabel(r.source)}</span>
          <span className="h-2.5 rounded-full bg-muted" title={`${sourceLabel(r.source)}: ${r.count}`}>
            <span className="block h-full rounded-full bg-[var(--primary)]" style={{ width: `${Math.max(2, (r.count / max) * 100)}%` }} />
          </span>
          <span className="text-right tabular text-muted-foreground">{r.count.toLocaleString('en-US')}</span>
        </li>
      ))}
    </ul>
  );
}

export default function AdminOverview() {
  const stats = useSWR<AdminStats>('/admin/stats');
  const queues = useSWR<Counts>('/admin/queues', { refreshInterval: 5000 });
  const health = useSWR<Health>('/health', { refreshInterval: 15000 });
  const [pinging, setPinging] = React.useState(false);
  const s = stats.data;

  async function ping() {
    setPinging(true);
    try {
      const r = await api<{ jobId: string }>('/admin/queues/ping', { method: 'POST' });
      toast.success(`Test job #${r.jobId} queued`);
      setTimeout(() => queues.mutate(), 600);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Queue unavailable');
    } finally {
      setPinging(false);
    }
  }

  return (
    <>
      <PageHeader title="Platform overview" description="Everything across every tenant. Changes here are audited." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Users" value={s?.users} icon={Users} hint={s ? `${s.signupsLast7d} new in the last 7 days` : undefined} />
        <StatCard label="Active users" value={s?.activeUsers} icon={UserCheck} hint={s ? `${s.suspendedUsers} suspended` : undefined} />
        <StatCard label="Workspaces" value={s?.workspaces} icon={Building2} hint="Tenants on the platform" />
        <StatCard label="Pro workspaces" value={s?.proWorkspaces} icon={Crown} hint={s && s.workspaces ? `${Math.round((s.proWorkspaces / s.workspaces) * 100)}% of workspaces` : undefined} />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="bKash revenue" value={s ? `৳${(s.revenueBdt ?? 0).toLocaleString('en-US')}` : undefined} icon={Wallet} hint="Approved bKash payments" />
        <StatCard
          label="Payments to verify" value={s?.pendingPayments} icon={Crown}
          hint={s?.pendingPayments ? <Link href="/admin/billing" className="text-primary hover:underline">Review now</Link> : 'Nothing waiting'}
        />
        <StatCard label="Applications" value={s?.applications?.total} icon={BriefcaseBusiness} hint={s?.applications ? `${s.applications.last30d} in 30 days, ${s.applications.submittedByAgent} applied by agent` : undefined} />
        <StatCard label="Agent runs" value={s?.agentRunsLast30d} icon={Bot} hint="Last 30 days" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <CardHeader>
            <CardTitle>New signups per day</CardTitle>
            <CardDescription>Last 14 days (UTC)</CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {s ? <SignupsChart data={s.signupsByDay} /> : <Skeleton className="h-[200px]" />}
          </CardContent>
        </Card>

        <Card className="min-w-0 lg:col-span-2">
          <CardHeader className="flex-row items-start justify-between">
            <div className="space-y-1">
              <CardTitle>System health</CardTitle>
              <CardDescription>Refreshes automatically</CardDescription>
            </div>
            <Activity className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-5">
            <ul className="space-y-2 text-sm">
              <li className="flex items-center justify-between"><span>PostgreSQL</span><span className="flex items-center gap-2">{health.data ? <><Dot ok={health.data.db === 'up'} /> {health.data.db}</> : health.error ? <><Dot ok={false} /> down</> : '…'}</span></li>
              <li className="flex items-center justify-between"><span>Redis / BullMQ</span><span className="flex items-center gap-2">{health.data ? <><Dot ok={health.data.redis === 'up'} /> {health.data.redis}</> : health.error ? <><Dot ok={false} /> down</> : '…'}</span></li>
            </ul>
            <div>
              <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">System queue</p>
              <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5">
                {(['waiting', 'active', 'delayed', 'completed', 'failed'] as const).map((k) => (
                  <div key={k} className="rounded-lg bg-muted/60 px-2 py-2">
                    <dd className={`text-lg font-semibold tabular ${k === 'failed' && (queues.data?.failed ?? 0) > 0 ? 'text-destructive' : ''}`}>{queues.data?.[k] ?? '–'}</dd>
                    <dt className="text-[11px] text-muted-foreground capitalize">{k}</dt>
                  </div>
                ))}
              </dl>
            </div>
            <Button variant="outline" size="sm" onClick={ping} disabled={pinging} className="w-full">
              {pinging ? <Loader2 className="animate-spin" /> : <Send />} Send test job
            </Button>
          </CardContent>
        </Card>
      </div>

      {!!s?.leadsBySource?.length && (
        <Card className="mt-6 min-w-0">
          <CardHeader>
            <CardTitle>Jobs found by source</CardTitle>
            <CardDescription>Leads discovered across every workspace</CardDescription>
          </CardHeader>
          <CardContent>
            <LeadsBySource rows={s.leadsBySource} />
          </CardContent>
        </Card>
      )}
    </>
  );
}
