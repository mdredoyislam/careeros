'use client';

import { can } from '@careeros/shared';
import { Bot, ChevronRight, Eye, FileCheck2, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { isActive, runsThisMonth, type RunList, type RunRow, type SavedSearch } from '@/components/agent/model';
import { RunsMeter, RunStatusBadge } from '@/components/agent/run-parts';
import { SearchCard } from '@/components/agent/search-card';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

export default function AgentPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const canRun = can(ws?.role, 'content.write');
  const runs = useSWR<RunList>(`/workspaces/${workspaceId}/agent/runs?pageSize=20`, {
    refreshInterval: (d) => (d?.items.some((r) => isActive(r.status)) ? 2000 : 0),
  });
  // Saved searches come from the discovery module; before it ships this 404s and we show a hint instead.
  const searches = useSWR<SavedSearch[]>(`/workspaces/${workspaceId}/saved-searches`, { shouldRetryOnError: false });
  const [busy, setBusy] = React.useState<string | null>(null);

  const activeSearches = new Set(runs.data?.items.filter((r) => isActive(r.status)).map((r) => r.search?.id));
  const usage = runs.data ? runs.data.usage ?? { used: runsThisMonth(runs.data.items), limit: null } : null;

  async function run(searchId: string) {
    setBusy(searchId);
    try {
      const r = await api<RunRow>(`/workspaces/${workspaceId}/agent/runs`, { method: 'POST', body: { searchId } });
      toast.success('Agent started');
      await runs.mutate();
      router.push(`/w/${workspaceId}/agent/runs/${r.id}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start the agent');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Job agent" description="Runs your saved searches on their schedule, shortlists the best matches, drafts applications and sends them for your approval." actions={ws && !canRun && <Badge tone="outline"><Eye className="size-3" /> Read-only</Badge>} />

      <Card className="mb-6 overflow-hidden">
        <div className="grid gap-5 bg-gradient-to-br from-primary/10 via-card to-card p-5 sm:p-6 md:grid-cols-[1fr_260px] md:items-center">
          <div className="min-w-0 space-y-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Bot className="size-5" aria-hidden /></div>
            <h2 className="text-lg font-semibold tracking-tight text-balance">Your agent finds jobs and drafts applications. You approve every one.</h2>
            <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
              <li className="flex items-start gap-2"><Search className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> Searches automatically, daily or weekly, set on each search</li>
              <li className="flex items-start gap-2"><FileCheck2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> Drafts a CV and cover letter per match</li>
              <li className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> Never applies without your approval; after it, can apply on Greenhouse, Lever, Ashby and Workable</li>
            </ul>
          </div>
          <div className="rounded-lg border bg-card p-4">
            {usage ? <RunsMeter used={usage.used} limit={usage.limit} /> : <Skeleton className="h-10" />}
          </div>
        </div>
      </Card>

      <section className="mb-8" aria-labelledby="searches-h">
        <h2 id="searches-h" className="mb-3 text-sm font-semibold">Saved searches</h2>
        {searches.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>
        ) : searches.error || !searches.data?.length ? (
          <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">
            {searches.error && (!(searches.error instanceof ApiError) || searches.error.status !== 404)
              ? 'Could not load your saved searches. Try again in a moment.'
              : <>No saved searches yet. Create one on the <Link href={`/w/${workspaceId}/discover`} className="font-medium text-primary underline-offset-4 hover:underline">Discover jobs page</Link> to give the agent something to run.</>}
          </CardContent></Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {searches.data.map((s) => <SearchCard key={s.id} search={s} canRun={canRun} busy={busy === s.id} active={activeSearches.has(s.id)} onRun={() => run(s.id)} />)}
          </div>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>Open a run to see each step and the drafts waiting for you.</CardDescription>
        </CardHeader>
        <CardContent className="p-0 pt-3">
          {runs.isLoading && <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
          {runs.data && !runs.data.items.length && <p className="p-8 text-center text-sm text-muted-foreground">No runs yet.</p>}
          <ul className="divide-y border-t" aria-label="Agent runs">
            {runs.data?.items.map((r) => (
              <li key={r.id}>
                <Link href={`/w/${workspaceId}/agent/runs/${r.id}`} className="flex min-w-0 items-center gap-3 px-4 py-3 transition hover:bg-accent/40 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.search?.name ?? 'Deleted search'}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.trigger === 'SCHEDULE' ? 'Scheduled' : r.triggeredBy?.name ?? 'Manual'} · {timeAgo(r.createdAt)} · {r.leadsFound} leads · {r.applicationsDrafted} drafts
                    </p>
                  </div>
                  <RunStatusBadge status={r.status} />
                  <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
