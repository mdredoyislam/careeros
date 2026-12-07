'use client';

import { ArrowRight, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Badge, Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { Textarea } from './cv-editor';
import { diffContent, SOURCE_LABEL, sourceTone, type CvContent, type CvVersion, type TailorResult } from './types';

export function TailorDialog({ open, onOpenChange, workspaceId, cvId, current, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; workspaceId: string; cvId: string; current: CvContent; onSaved: (v: CvVersion) => void;
}) {
  const [jd, setJd] = React.useState('');
  const [jobTitle, setJobTitle] = React.useState('');
  const [preview, setPreview] = React.useState<TailorResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const base = `/workspaces/${workspaceId}/cvs/${cvId}`;
  const changes = preview ? diffContent(current, preview.content) : [];

  const reset = () => { setPreview(null); setBusy(false); };

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setPreview(await api<TailorResult>(`${base}/tailor`, { method: 'POST', body: { jobDescription: jd, jobTitle: jobTitle || undefined, preview: true } }));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Tailoring failed');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview) return;
    setBusy(true);
    try {
      const v = await api<CvVersion>(`${base}/versions`, {
        method: 'POST',
        body: { content: preview.content, source: preview.source, jobTitle: jobTitle || undefined, note: jobTitle ? `Tailored for ${jobTitle}` : 'Tailored to a job' },
      });
      toast.success(`Saved as version ${v.number}`);
      onSaved(v);
      onOpenChange(false);
      reset();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save');
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto"
        title={preview ? 'Review the changes' : 'Tailor to a job'}
        description={preview ? 'Nothing is saved until you confirm. Facts like employers, dates, numbers and skills are never added.' : 'Paste the job description. We reorder and rephrase what’s already in your CV; we never invent experience.'}
      >
        {!preview ? (
          <form onSubmit={run} className="min-w-0 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="tailor-title">Job title (optional)</Label>
              <Input id="tailor-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={120} placeholder="Senior Backend Engineer" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tailor-jd">Job description</Label>
              <Textarea id="tailor-jd" rows={9} required minLength={20} maxLength={20000} value={jd} onChange={(e) => setJd(e.target.value)} placeholder="Paste the full job post…" />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || jd.trim().length < 20}><Wand2 /> {busy ? 'Tailoring…' : 'Preview changes'}</Button>
            </div>
          </form>
        ) : (
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={sourceTone(preview.source)}>{preview.source === 'AI_TAILORED' ? <Sparkles className="size-3" /> : <ShieldCheck className="size-3" />}{SOURCE_LABEL[preview.source]}</Badge>
              <span className="text-sm text-muted-foreground tabular">
                Job match score {preview.before} <ArrowRight className="inline size-3.5" aria-label="to" /> <span className="font-medium text-foreground">{preview.after}</span>
              </span>
            </div>
            {preview.source === 'RULES_TAILORED' && (
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Rules-based tailoring: skills and bullets that match the job were moved first. Wording is unchanged.</p>
            )}
            {preview.notes.length > 0 && preview.source === 'AI_TAILORED' && (
              <ul className="list-disc space-y-1 pl-5 text-sm">{preview.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium">Changes ({changes.length})</p>
              {!changes.length ? (
                <p className="text-sm text-muted-foreground">Your CV already leads with what this job asks for. Nothing to change.</p>
              ) : (
                <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {changes.map((c, i) => (
                    <li key={i} className="min-w-0 rounded-lg border p-3 text-sm">
                      <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">{c.section}</span><Badge tone="outline">{c.kind}</Badge></p>
                      {c.before && c.kind !== 'rewritten' && <p className="break-words text-muted-foreground line-through decoration-muted-foreground/50">{c.before}</p>}
                      <p className="break-words">{c.after}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {preview.reverted.length > 0 && (
              <details className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                <summary className="cursor-pointer font-medium">{preview.reverted.length} suggestion(s) reverted by the fact check</summary>
                <ul className="mt-2 list-disc space-y-0.5 pl-4">{preview.reverted.map((r, i) => <li key={i}>{r}</li>)}</ul>
              </details>
            )}

            {preview.keywords.missing.length > 0 && (
              <p className="text-xs text-muted-foreground">Still missing from your CV: {preview.keywords.missing.join(', ')}. Add them yourself only if they’re true.</p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>Back</Button>
              <Button onClick={save} disabled={busy || !changes.length}>{busy ? 'Saving…' : 'Save as new version'}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
