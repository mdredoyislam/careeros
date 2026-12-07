'use client';

import { can } from '@careeros/shared';
import { ArrowLeft, Ban, ChevronRight, Info, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { isActive, pollInterval, type RunDetail } from '@/components/agent/model';
import { RunStatusBadge, StepTimeline } from '@/components/agent/run-parts';
import { ScorePill, StatusBadge, SubmitBadge } from '@/components/jobs/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

export default function RunPage() {
  const { workspaceId, runId } = useParams<{ workspaceId: string; runId: string }>();
  const ws = useWorkspace(workspaceId);
  const canWrite = can(ws?.role, 'content.write');
  const key = `/workspaces/${workspaceId}/agent/runs/${runId}`;
  const { data: run, error, mutate } = useSWR<RunDetail>(key, { refreshInterval: (d) => pollInterval(d?.status) });
  const [busy, setBusy] = React.useState(false);

  async function cancel() {
    setBusy(true);
    try {
      await mutate(await api<RunDetail>(`${key}/cancel`, { method: 'POST' }), { revalidate: false });
      toast.success('Run cancelled');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not cancel');
    } finally {
      setBusy(false);
    }
  }

  const back = <Link href={`/w/${workspaceId}/agent`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Job agent</Link>;
  if (error) return <>{back}<Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{error instanceof ApiError && error.status === 404 ? 'This run does not exist.' : 'Could not load this run.'}</CardContent></Card></>;
  if (!run) return <>{back}<Skeleton className="mb-4 h-10 w-64" /><Skeleton className="h-64" /></>;

  return (
    <>
      {back}
      <PageHeader
        title={run.search?.name ?? 'Agent run'}
        description={<span className="inline-flex flex-wrap items-center gap-2"><RunStatusBadge status={run.status} /> {run.trigger === 'SCHEDULE' ? 'Scheduled run' : `Started by ${run.triggeredBy?.name ?? 'a member'}`} · {timeAgo(run.createdAt)}</span>}
        actions={canWrite && isActive(run.status) && <Button variant="outline" size="sm" disabled={busy} onClick={cancel}><Ban /> Cancel run</Button>}
      />

      {run.error && <p className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm break-words text-destructive">{run.error}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card>
          <CardHeader>
            <CardTitle>What the agent did</CardTitle>
            <CardDescription>{run.leadsFound} leads found · {run.applicationsDrafted} drafted</CardDescription>
          </CardHeader>
          <CardContent><StepTimeline steps={run.steps} status={run.status} /></CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">Drafts for your review {run.usedAi && <Badge tone="brand"><Sparkles className="size-3" /> AI cover letters</Badge>}</CardTitle>
            <CardDescription>{run.applications.some((a) => a.status === 'PENDING_APPROVAL') ? 'Sent for approval. Nothing is submitted until an admin approves each one.' : 'Nothing has been sent. Check each draft, then request approval.'}</CardDescription>
          </CardHeader>
          <CardContent className="p-0 pt-3">
            {!run.applications.length ? (
              <p className="flex items-start gap-2 border-t p-5 text-sm text-muted-foreground"><Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {isActive(run.status) ? 'Drafts appear here as the agent writes them.' : 'No applications were drafted in this run.'}</p>
            ) : (
              <ul className="divide-y border-t" aria-label="Drafted applications">
                {run.applications.map((a) => (
                  <li key={a.id} className="flex min-w-0 flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{a.job.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{a.job.company}{a.job.location ? ` · ${a.job.location}` : ''}{a.job.remote ? ' · Remote' : ''}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ScorePill score={a.matchScore} />
                      <StatusBadge status={a.status} />
                      {a.submitState && <SubmitBadge state={a.submitState} />}
                      <Button asChild size="sm" variant={a.status === 'DRAFT' ? 'default' : 'outline'}>
                        <Link href={`/w/${workspaceId}/jobs/applications/${a.id}`}>{a.status === 'DRAFT' ? 'Review & request approval' : 'Open'} <ChevronRight /></Link>
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
