'use client';

import { can } from '@careeros/shared';
import { Building2, MapPin, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { ApplicationBoard } from '@/components/jobs/board';
import { ImportJobDialog } from '@/components/jobs/import-dialog';
import type { ApplicationRow, JobRow } from '@/components/jobs/model';
import { ApprovalsList } from '@/components/jobs/approvals';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Input, Skeleton } from '@/components/ui/primitives';
import { useWorkspace } from '@/lib/session';
import { cn, timeAgo } from '@/lib/utils';

type Tab = 'jobs' | 'applications' | 'approvals';

export default function JobsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const canWrite = can(ws?.role, 'content.write');
  const canApprove = can(ws?.role, 'content.approve');
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested === 'applications' || (requested === 'approvals' && canApprove) ? requested : 'jobs';
  const [adding, setAdding] = React.useState(false);
  const [q, setQ] = React.useState('');

  const jobs = useSWR<JobRow[]>(`/workspaces/${workspaceId}/jobs`);
  const apps = useSWR<ApplicationRow[]>(`/workspaces/${workspaceId}/applications`);
  const pending = apps.data?.filter((a) => a.status === 'PENDING_APPROVAL') ?? [];
  const base = `/w/${workspaceId}/jobs`;
  const setTab = (t: Tab) => router.replace(t === 'jobs' ? base : `${base}?tab=${t}`, { scroll: false });

  const needle = q.trim().toLowerCase();
  const shown = jobs.data?.filter((j) => !needle || `${j.title} ${j.company} ${j.location ?? ''}`.toLowerCase().includes(needle));

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'jobs', label: 'Jobs', count: jobs.data?.length },
    { key: 'applications', label: 'Applications', count: apps.data?.length },
    ...(canApprove ? [{ key: 'approvals' as Tab, label: 'Approvals', count: pending.length }] : []),
  ];

  return (
    <>
      <PageHeader
        title="Applications"
        description="Save jobs, tailor each application, and get it approved before you apply."
        actions={canWrite && <Button onClick={() => setAdding(true)}><Plus /> Add job</Button>}
      />

      <div role="tablist" aria-label="Jobs sections" className="mb-5 flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <button
            key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={cn('-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition', tab === t.key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {t.label}
            {t.count != null && t.count > 0 && <Badge tone={t.key === 'approvals' ? 'warning' : 'default'} className="px-1.5 tabular">{t.count}</Badge>}
          </button>
        ))}
      </div>

      {tab === 'jobs' && (
        <>
          {!!jobs.data?.length && (
            <div className="relative mb-4 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search jobs" aria-label="Search jobs" className="pl-9" />
            </div>
          )}
          {jobs.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
          ) : !jobs.data?.length ? (
            <Card>
              <CardContent className="py-14 text-center">
                <Building2 className="mx-auto size-6 text-muted-foreground" />
                <p className="mt-3 text-sm font-medium">No jobs saved yet</p>
                <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Paste a job link or the posting text. We’ll pull out the keywords and score it against your CV.</p>
                {canWrite && <Button className="mt-4" onClick={() => setAdding(true)}><Plus /> Add your first job</Button>}
              </CardContent>
            </Card>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown!.map((j) => (
                <li key={j.id}>
                  <Link href={`${base}/${j.id}`} className="flex h-full flex-col rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition hover:border-primary/40 hover:shadow-sm focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none">
                    <p className="truncate font-medium">{j.title}</p>
                    <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                      <span className="truncate">{j.company}</span>
                      {j.location && <><span aria-hidden>·</span><MapPin className="size-3.5 shrink-0" /><span className="truncate">{j.location}</span></>}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {j.remote && <Badge tone="brand">Remote</Badge>}
                      {j.keywords.slice(0, 3).map((k) => <Badge key={k} tone="outline">{k}</Badge>)}
                    </div>
                    <p className="mt-auto pt-3 text-xs text-muted-foreground">
                      Added {timeAgo(j.createdAt)}{j._count.applications ? ` · ${j._count.applications} application${j._count.applications > 1 ? 's' : ''}` : ''}
                    </p>
                  </Link>
                </li>
              ))}
              {shown!.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground sm:col-span-2 xl:col-span-3">No jobs match “{q}”.</li>}
            </ul>
          )}
        </>
      )}

      {tab === 'applications' && <ApplicationBoard rows={apps.data} loading={apps.isLoading} hrefFor={(id) => `${base}/applications/${id}`} />}

      {tab === 'approvals' && canApprove && <ApprovalsList workspaceId={workspaceId} rows={pending} loading={apps.isLoading} onChanged={() => apps.mutate()} />}

      {canWrite && <ImportJobDialog open={adding} onOpenChange={setAdding} workspaceId={workspaceId} onCreated={(id) => { jobs.mutate(); router.push(`${base}/${id}`); }} />}
    </>
  );
}
