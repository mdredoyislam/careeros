'use client';

import { can } from '@careeros/shared';
import { ArrowLeft, Eye, Pencil, Printer, RotateCcw, Save, Upload, Wand2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { AtsPanel } from '@/components/cv/ats-panel';
import { CvDocument } from '@/components/cv/cv-document';
import { clean, CvEditor, Textarea, type AiWrite } from '@/components/cv/cv-editor';
import { ImportIntoDialog } from '@/components/cv/import-dialog';
import { TailorDialog } from '@/components/cv/tailor-dialog';
import { normalize, SOURCE_LABEL, sourceTone, TEMPLATES, type AtsResult, type CvContent, type CvDetail, type CvTemplate, type CvVersion, type VersionBrief } from '@/components/cv/types';
import { VersionHistory } from '@/components/cv/version-history';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { cn } from '@/lib/utils';

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

export default function CvEditorPage() {
  const { workspaceId, cvId } = useParams<{ workspaceId: string; cvId: string }>();
  const ws = useWorkspace(workspaceId);
  const canWrite = !!ws && can(ws.role, 'content.write');
  const base = `/workspaces/${workspaceId}/cvs/${cvId}`;
  const cv = useSWR<CvDetail>(base);
  const versions = useSWR<VersionBrief[]>(`${base}/versions`);
  const aiStatus = useSWR<{ engine: 'workspace' | 'claude' | 'free' | null; label: string | null }>(`/workspaces/${workspaceId}/cvs/ai-status`);

  const [viewing, setViewing] = React.useState<number | null>(null); // null = latest, editable
  const old = useSWR<CvVersion>(viewing != null ? `${base}/versions/${viewing}` : null);
  const [draft, setDraft] = React.useState<CvContent | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [tab, setTab] = React.useState<'edit' | 'preview'>('edit');
  const [tailoring, setTailoring] = React.useState(false);
  const [updating, setUpdating] = React.useState(false);
  const [jd, setJd] = React.useState('');
  const [ats, setAts] = React.useState<AtsResult>();
  const [scoring, setScoring] = React.useState(false);

  // Seed the draft from the server once (and after a save), never over unsaved edits.
  React.useEffect(() => {
    if (cv.data && !dirty) setDraft(normalize(cv.data.latest.content));
  }, [cv.data, dirty]);

  const latest = cv.data?.latest.number;
  const shown = viewing != null && viewing !== latest ? old.data : null;
  const content = shown ? normalize(shown.content) : draft;
  const readOnly = !canWrite || !!shown;

  const score = React.useCallback(async (version?: number) => {
    setScoring(true);
    try {
      setAts(await api<AtsResult>(`${base}/score`, { method: 'POST', body: { jobDescription: jd.trim() || undefined, version } }));
    } catch (e) { fail(e); } finally { setScoring(false); }
  }, [base, jd]);

  // Score the version on screen (saved content; unsaved edits score after saving).
  React.useEffect(() => {
    if (latest) score(viewing ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest, viewing]);

  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Suggestions arrive fact-checked; anything the API kept as-is is listed so the user knows why.
  const aiWrite: AiWrite = async (t) => {
    if (!draft) return null;
    try {
      const r = await api<{ summary?: string; bullets?: string[]; kept: string[]; engine: string }>(`${base}/write`, { method: 'POST', body: { ...t, content: clean(draft) } });
      if (r.kept.length) toast.message('Some lines kept as you wrote them', { description: r.kept.slice(0, 3).join(' · ') });
      else toast.success(`Written with ${aiStatus.data?.label ?? 'AI'}. Review it, then save.`);
      return r;
    } catch (e) { fail(e); return null; }
  };

  function edit(c: CvContent) {
    setDraft(c);
    setDirty(true);
  }

  async function afterSave(msg?: string) {
    setDirty(false);
    setViewing(null);
    await Promise.all([cv.mutate(), versions.mutate()]);
    if (msg) toast.success(msg);
  }

  async function save(content: CvContent, note?: string) {
    setSaving(true);
    try {
      const v = await api<CvVersion>(`${base}/versions`, { method: 'POST', body: { content: clean(content), note } });
      await afterSave(`Saved version ${v.number}`);
    } catch (e) { fail(e); } finally { setSaving(false); }
  }

  async function updateMeta(patch: { title?: string; template?: CvTemplate }) {
    try {
      await api(base, { method: 'PATCH', body: patch });
      cv.mutate();
    } catch (e) { fail(e); }
  }

  if (cv.error instanceof ApiError && cv.error.status === 404) {
    return (
      <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">This CV doesn’t exist or was deleted. <Link className="text-primary underline-offset-4 hover:underline" href={`/w/${workspaceId}/cv`}>Back to CVs</Link></CardContent></Card>
    );
  }

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1">
          <Link href={`/w/${workspaceId}/cv`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> All CVs</Link>
          {!cv.data ? <Skeleton className="h-8 w-56" /> : canWrite ? (
            <Input aria-label="CV title" defaultValue={cv.data.title} key={cv.data.title} maxLength={100}
              className="h-auto border-transparent bg-transparent px-0 text-2xl font-semibold tracking-tight shadow-none hover:border-input focus-visible:px-2"
              onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== cv.data!.title) updateMeta({ title: t }); }} />
          ) : <h1 className="truncate text-2xl font-semibold tracking-tight">{cv.data.title}</h1>}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {cv.data && <span className="tabular">Version {viewing ?? latest}{shown ? ` of ${latest}` : ''}</span>}
            {cv.data && (shown ?? cv.data.latest).source !== 'MANUAL' && <Badge tone={sourceTone((shown ?? cv.data.latest).source)}>{SOURCE_LABEL[(shown ?? cv.data.latest).source]}</Badge>}
            {dirty && !shown && <Badge tone="warning">Unsaved changes</Badge>}
            {!canWrite && <Badge tone="outline">Read only</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {cv.data && (
            <Select aria-label="Template" value={cv.data.template} disabled={!canWrite} onChange={(e) => updateMeta({ template: e.target.value as CvTemplate })}>
              {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </Select>
          )}
          <Button variant="outline" asChild>
            <Link href={`/w/${workspaceId}/cv/${cvId}/print${viewing ? `?v=${viewing}` : ''}`} target="_blank"><Printer /> Export PDF</Link>
          </Button>
          {canWrite && !shown && <Button variant="outline" onClick={() => setUpdating(true)} disabled={!cv.data || dirty} title={dirty ? 'Save your changes first' : undefined}><Upload /> Update from file</Button>}
          {canWrite && !shown && <Button variant="outline" onClick={() => setTailoring(true)} disabled={!cv.data || dirty} title={dirty ? 'Save your changes first' : undefined}><Wand2 /> Tailor to a job</Button>}
          {canWrite && !shown && <Button onClick={() => draft && save(draft)} disabled={!dirty || saving}><Save /> {saving ? 'Saving…' : 'Save version'}</Button>}
          {canWrite && shown && <Button onClick={() => save(normalize(shown.content), `Restored from v${shown.number}`)} disabled={saving || dirty} title={dirty ? 'Save or discard your edits first' : undefined}><RotateCcw /> Restore v{shown.number}</Button>}
        </div>
      </div>

      {shown && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-muted/50 px-4 py-2.5 text-sm">
          <span className="min-w-0 flex-1">You’re viewing version {shown.number}. Versions are read-only; restoring creates a new version.</span>
          <Button size="sm" variant="ghost" onClick={() => setViewing(null)}>Back to latest</Button>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <div className="inline-flex rounded-lg border bg-card p-0.5 xl:hidden" role="tablist" aria-label="Editor view">
            {(['edit', 'preview'] as const).map((t) => (
              <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)}
                className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition', tab === t ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground')}>
                {t === 'edit' ? <><Pencil className="size-3.5" /> {readOnly ? 'Details' : 'Edit'}</> : <><Eye className="size-3.5" /> Preview</>}
              </button>
            ))}
          </div>

          {!content ? <Skeleton className="h-96" /> : (
            <div className="grid min-w-0 grid-cols-1 gap-6 2xl:grid-cols-2">
              <div className={cn('min-w-0', tab !== 'edit' && 'hidden xl:block')}>
                <CvEditor value={content} onChange={edit} disabled={readOnly} onAiWrite={aiStatus.data?.engine ? aiWrite : undefined} />
              </div>
              <div className={cn('min-w-0', tab !== 'preview' && 'hidden xl:block')}>
                <div className="sticky top-20">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Live preview</p>
                  <div className="overflow-hidden rounded-xl border shadow-sm">
                    <CvDocument content={content} template={cv.data?.template} className="p-5 sm:p-8" />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="min-w-0 space-y-4">
          <AtsPanel result={ats} loading={scoring} onRescore={() => score(viewing ?? undefined)} jobScoped={!!jd.trim()} />
          <Card className="min-w-0">
            <CardHeader><CardTitle>Score against a job</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <Label htmlFor="ats-jd" className="sr-only">Job description</Label>
              <Textarea id="ats-jd" rows={4} value={jd} onChange={(e) => setJd(e.target.value)} placeholder="Paste a job description to check keyword match" />
              <Button size="sm" variant="outline" className="w-full" onClick={() => score(viewing ?? undefined)} disabled={scoring}>Check keywords</Button>
            </CardContent>
          </Card>
          <VersionHistory versions={versions.data} selected={viewing ?? latest} onSelect={(n) => setViewing(n === latest ? null : n)} />
        </aside>
      </div>

      <ImportIntoDialog open={updating} onOpenChange={setUpdating} base={base} version={latest}
        onDone={() => { setUpdating(false); afterSave(); }} />

      {cv.data && draft && (
        <TailorDialog open={tailoring} onOpenChange={setTailoring} workspaceId={workspaceId} cvId={cvId} current={draft}
          onSaved={() => afterSave()} />
      )}
    </>
  );
}
