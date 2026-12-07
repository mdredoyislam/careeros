'use client';

import { can } from '@careeros/shared';
import { ArrowLeft, Info, Loader2, Save, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { SubmitPanel, TransitionButtons, useMailboxConnected } from '@/components/jobs/actions';
import { CvVersionPicker } from '@/components/jobs/cv-picker';
import { fail, Textarea } from '@/components/jobs/import-dialog';
import { applyRoute, submitPoll, type ApplicationDetail } from '@/components/jobs/model';
import { ScoreRing, StatusBadge, Timeline } from '@/components/jobs/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

const SOURCE_LABEL = { AI: 'AI-tailored', TEMPLATE: 'Template', MANUAL: 'Edited' } as const;

export default function ApplicationPage() {
  const { workspaceId, applicationId } = useParams<{ workspaceId: string; applicationId: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const ws = useWorkspace(workspaceId);
  const canWrite = can(ws?.role, 'content.write');
  const key = `/workspaces/${workspaceId}/applications/${applicationId}`;
  const { data: a, error, mutate } = useSWR<ApplicationDetail>(key, { refreshInterval: (d) => submitPoll(d?.submitState) });
  const mailbox = useMailboxConnected(workspaceId);
  const route = a ? applyRoute(a.job, mailbox) : null;
  const emailTo = route === 'email' ? a?.job.applyEmail : null;
  const canApprove = can(ws?.role, 'content.approve');
  const editable = canWrite && a?.status === 'DRAFT';

  const [letter, setLetter] = React.useState('');
  const [cvId, setCvId] = React.useState('');
  const [versionId, setVersionId] = React.useState('');
  const [generating, setGenerating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const loaded = React.useRef(false);
  const dirty = !!a && letter !== (a.coverLetter ?? '');

  // Seed the local editor once per load; later SWR refreshes must not clobber what the user is typing.
  React.useEffect(() => {
    if (!a || loaded.current) return;
    loaded.current = true;
    setLetter(a.coverLetter ?? '');
    setVersionId(a.cvVersionId ?? '');
  }, [a]);

  const generate = React.useCallback(async (cvVersionId?: string) => {
    setGenerating(true);
    try {
      const next = await api<ApplicationDetail>(`${key}/cover-letter`, { method: 'POST', body: cvVersionId ? { cvVersionId } : {} });
      setLetter(next.coverLetter ?? '');
      await mutate(next, { revalidate: false });
      toast.success(next.coverSource === 'AI' ? 'Cover letter tailored from your CV' : 'Cover letter drafted from your CV');
    } catch (e) { fail(e); } finally { setGenerating(false); }
  }, [key, mutate]);

  // Arriving from "Prepare application": draft the letter straight away so the user starts by editing, not waiting.
  const autoRan = React.useRef(false);
  React.useEffect(() => {
    if (autoRan.current || !a || params.get('generate') !== '1') return;
    autoRan.current = true;
    router.replace(`/w/${workspaceId}/jobs/applications/${applicationId}`, { scroll: false });
    if (editable && a.cvVersionId && !a.coverLetter) generate();
  }, [a, editable, params, router, workspaceId, applicationId, generate]);

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      const body: Record<string, string> = {};
      if (dirty) body.coverLetter = letter;
      if (versionId && versionId !== a?.cvVersionId) body.cvVersionId = versionId;
      if (!Object.keys(body).length) return true;
      const next = await api<ApplicationDetail>(key, { method: 'PATCH', body });
      await mutate(next, { revalidate: false });
      toast.success('Saved');
      return true;
    } catch (e) { fail(e); return false; } finally { setSaving(false); }
  }

  async function remove() {
    if (!confirm('Delete this application?')) return;
    try {
      await api(key, { method: 'DELETE' });
      router.replace(`/w/${workspaceId}/jobs?tab=applications`);
    } catch (e) { fail(e); }
  }

  if (error) return <p className="py-16 text-center text-sm text-muted-foreground">This application doesn’t exist. <Link href={`/w/${workspaceId}/jobs?tab=applications`} className="text-primary hover:underline">Back to applications</Link></p>;

  return (
    <>
      <Link href={`/w/${workspaceId}/jobs?tab=applications`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Applications</Link>
      {!a ? <Skeleton className="mb-6 h-14 w-2/3" /> : (
        <PageHeader
          title={a.job.title}
          description={<span className="flex flex-wrap items-center gap-2"><Link href={`/w/${workspaceId}/jobs/${a.job.id}`} className="font-medium text-foreground hover:underline">{a.job.company}</Link><StatusBadge status={a.status} /></span>}
          actions={canWrite && (a.status === 'DRAFT' || a.status === 'WITHDRAWN') && <Button variant="ghost" size="icon" aria-label="Delete application" onClick={remove}><Trash2 /></Button>}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {a && (a.nextStatuses.length > 0 || a.status === 'APPROVED' || !!a.submitState) && (
            <Card className={a.status === 'APPROVED' ? 'border-primary/30 bg-primary/[0.03]' : undefined}>
              <CardContent className="space-y-3">
                {a.status === 'APPROVED' && (
                  <p className="flex gap-2 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                    {a.submitState === 'QUEUED' || a.submitState === 'RUNNING'
                      ? `Approved${a.approvedBy ? ` by ${a.approvedBy.name}` : ''}. The agent is applying for you; this updates by itself.`
                      : `Approved${a.approvedBy ? ` by ${a.approvedBy.name}` : ''}. Apply on the company’s site yourself, then mark it as submitted${route ? ', or let the agent apply for you' : ''}.`}
                  </p>
                )}
                <SubmitPanel
                  workspaceId={workspaceId} id={a.id} status={a.status} state={a.submitState} message={a.submitMessage} proof={a.submitProof}
                  jobUrl={a.job.url} emailTo={emailTo} canManage={canApprove} onChanged={() => mutate()}
                />
                {a.status === 'PENDING_APPROVAL' && !can(ws?.role, 'content.approve') && <p className="text-sm text-muted-foreground">Waiting for an admin to review.</p>}
                <TransitionButtons
                  workspaceId={workspaceId} id={a.id} status={a.status} next={a.submitState === 'QUEUED' || a.submitState === 'RUNNING' ? a.nextStatuses.filter((s) => s !== 'SUBMITTED') : a.nextStatuses} jobUrl={a.job.url}
                  beforeRequest={save} offerAutoSubmit={canApprove && !!route} emailTo={emailTo}
                  onDone={() => { loaded.current = false; mutate(); }}
                />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Cover letter</CardTitle>
                {a?.coverSource && <Badge tone={a.coverSource === 'AI' ? 'brand' : 'outline'}>{SOURCE_LABEL[a.coverSource]}</Badge>}
              </div>
              <CardDescription>Built only from facts in your CV. Edit freely before sending it for approval.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {editable && (
                <div className="space-y-2">
                  <Label>CV version</Label>
                  <CvVersionPicker workspaceId={workspaceId} cvId={cvId} onCvChange={setCvId} value={versionId} onChange={setVersionId} />
                  {a?.cvVersionId && !cvId && <p className="text-xs text-muted-foreground">A CV version is attached. Pick another to switch.</p>}
                </div>
              )}
              {!a ? <Skeleton className="h-64" /> : (
                <Textarea
                  aria-label="Cover letter" rows={16} value={letter} readOnly={!editable} onChange={(e) => setLetter(e.target.value)} maxLength={20000}
                  placeholder={editable ? 'Generate a draft from your CV, or write your own.' : 'No cover letter yet.'}
                  className="min-h-64 leading-relaxed"
                />
              )}
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={generating || !(versionId || a?.cvVersionId)} onClick={() => {
                    if (dirty && !confirm('Replace your edits with a new draft?')) return;
                    generate(versionId && versionId !== a?.cvVersionId ? versionId : undefined);
                  }}>
                    {generating ? <Loader2 className="animate-spin" /> : <Sparkles />} {a?.coverLetter ? 'Regenerate' : 'Generate'}
                  </Button>
                  <Button variant="secondary" disabled={saving || (!dirty && versionId === (a?.cvVersionId ?? ''))} onClick={save}><Save /> Save</Button>
                </div>
              )}
              {a && a.status !== 'DRAFT' && canWrite && <p className="text-xs text-muted-foreground">Locked while {a.status === 'PENDING_APPROVAL' ? 'in review' : 'approved'}. Reopen as draft to edit.</p>}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardContent className="flex items-center gap-4">
              <ScoreRing score={a?.matchScore} />
              <div className="min-w-0">
                <p className="text-sm font-medium">Match score</p>
                <p className="text-xs text-muted-foreground">Job keywords found in the chosen CV version.</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
            <CardContent>
              {!a ? <Skeleton className="h-24" /> : <Timeline events={a.events} />}
              {a?.submittedAt && <p className="mt-4 text-xs text-muted-foreground">Submitted {timeAgo(a.submittedAt)}</p>}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
