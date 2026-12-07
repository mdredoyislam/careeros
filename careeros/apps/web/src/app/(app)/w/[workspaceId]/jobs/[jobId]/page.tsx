'use client';

import { can } from '@careeros/shared';
import { ArrowLeft, ExternalLink, FileText, MapPin, Trash2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { CvVersionPicker } from '@/components/jobs/cv-picker';
import { fail } from '@/components/jobs/import-dialog';
import { safeHref, type JobDetail, type Match } from '@/components/jobs/model';
import { ScoreRing, StatusBadge } from '@/components/jobs/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

export default function JobDetailPage() {
  const { workspaceId, jobId } = useParams<{ workspaceId: string; jobId: string }>();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const canWrite = can(ws?.role, 'content.write');
  const { data: job, error } = useSWR<JobDetail>(`/workspaces/${workspaceId}/jobs/${jobId}`);
  const [cvId, setCvId] = React.useState('');
  const [versionId, setVersionId] = React.useState('');
  const match = useSWR<Match>(versionId ? `/workspaces/${workspaceId}/jobs/${jobId}/match?cvVersionId=${encodeURIComponent(versionId)}` : null);
  const [busy, setBusy] = React.useState(false);
  const base = `/w/${workspaceId}/jobs`;
  const href = safeHref(job?.url);

  async function prepare() {
    setBusy(true);
    try {
      const a = await api<{ id: string }>(`/workspaces/${workspaceId}/applications`, { method: 'POST', body: { jobId, cvVersionId: versionId } });
      router.push(`${base}/applications/${a.id}?generate=1`);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  async function remove() {
    if (!job || !confirm(`Delete “${job.title}” and its applications?`)) return;
    try {
      await api(`/workspaces/${workspaceId}/jobs/${jobId}`, { method: 'DELETE' });
      toast.success('Job deleted');
      router.replace(base);
    } catch (e) { fail(e); }
  }

  if (error) return <p className="py-16 text-center text-sm text-muted-foreground">This job doesn’t exist or was deleted. <Link href={base} className="text-primary hover:underline">Back to jobs</Link></p>;

  return (
    <>
      <Link href={base} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Jobs</Link>
      {!job ? <Skeleton className="mb-6 h-14 w-2/3" /> : (
        <PageHeader
          title={job.title}
          description={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-foreground">{job.company}</span>
              {job.location && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{job.location}</span>}
              {job.remote && <Badge tone="brand">Remote</Badge>}
              {job.salary && <span className="inline-flex items-center gap-1"><Wallet className="size-3.5" />{job.salary}</span>}
            </span>
          }
          actions={<>
            {href && <Button asChild variant="outline"><a href={href} target="_blank" rel="noopener noreferrer"><ExternalLink /> View posting</a></Button>}
            {canWrite && <Button variant="ghost" size="icon" aria-label="Delete job" onClick={remove}><Trash2 /></Button>}
          </>}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="min-w-0">
          <CardHeader><CardTitle>Job description</CardTitle></CardHeader>
          <CardContent>
            {!job ? <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-4" />)}</div> : (
              <div className="max-h-[60vh] overflow-y-auto pr-1 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{job.description}</div>
            )}
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Match with your CV</CardTitle>
              <CardDescription>Keyword overlap between this posting and a CV version.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <CvVersionPicker workspaceId={workspaceId} cvId={cvId} onCvChange={setCvId} value={versionId} onChange={setVersionId} />
              <div className="flex items-center gap-4">
                <ScoreRing score={match.data?.matchScore ?? null} size={64} />
                <p className="text-sm text-muted-foreground">
                  {!versionId ? 'Pick a CV version to see how well it matches.' : !match.data ? 'Scoring…'
                    : `${match.data.matched.length} of ${match.data.matched.length + match.data.missing.length} keywords found in your CV.`}
                </p>
              </div>
              {match.data && (
                <div className="space-y-3">
                  {!!match.data.matched.length && <div className="flex flex-wrap gap-1.5">{match.data.matched.map((k) => <Badge key={k} tone="success">{k}</Badge>)}</div>}
                  {!!match.data.missing.length && (
                    <div>
                      <p className="mb-1.5 text-xs font-medium text-muted-foreground">Not in your CV</p>
                      <div className="flex flex-wrap gap-1.5">{match.data.missing.map((k) => <Badge key={k} tone="outline">{k}</Badge>)}</div>
                    </div>
                  )}
                </div>
              )}
              {canWrite && (
                <Button className="w-full" disabled={!versionId || busy} onClick={prepare}><FileText /> Prepare application</Button>
              )}
            </CardContent>
          </Card>

          {!match.data && !!job?.keywords.length && (
            <Card>
              <CardHeader><CardTitle>Keywords</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">{job.keywords.map((k) => <Badge key={k} tone="outline">{k}</Badge>)}</CardContent>
            </Card>
          )}

          {!!job?.applications.length && (
            <Card>
              <CardHeader><CardTitle>Applications for this job</CardTitle></CardHeader>
              <CardContent className="p-0 pb-2">
                <ul className="divide-y">
                  {job.applications.map((a) => (
                    <li key={a.id}>
                      <Link href={`${base}/applications/${a.id}`} className="flex items-center gap-2 px-5 py-2.5 text-sm hover:bg-accent/50">
                        <StatusBadge status={a.status} />
                        {a.matchScore != null && <span className="text-muted-foreground tabular">{a.matchScore}%</span>}
                        <span className="ml-auto text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
