'use client';

import { ClipboardPaste, Link2, Loader2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

/** The primitives have no textarea; this matches Input's look. */
export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'flex w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50 read-only:bg-muted/40',
        className,
      )}
      {...props}
    />
  );
}

type Mode = 'url' | 'paste';

export function ImportJobDialog({ open, onOpenChange, workspaceId, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; workspaceId: string; onCreated: (id: string) => void }) {
  const [mode, setMode] = React.useState<Mode>('url');
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    try {
      const job = mode === 'url'
        ? await api<{ id: string }>(`/workspaces/${workspaceId}/jobs/import`, { method: 'POST', body: { url: f.url } })
        : await api<{ id: string }>(`/workspaces/${workspaceId}/jobs`, {
          method: 'POST',
          body: { title: f.title, company: f.company, description: f.description, location: f.location || undefined, url: f.url || undefined, remote: f.remote === 'on' },
        });
      toast.success('Job added');
      onOpenChange(false);
      onCreated(job.id);
    } catch (err) {
      // Pages that block bots or ship no text are common; nudge to paste instead of a dead end.
      if (mode === 'url' && err instanceof ApiError && err.status === 400) setMode('paste');
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const tab = (m: Mode, label: string, Icon: typeof Link2) => (
    <button
      type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
      className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition', mode === m ? 'bg-card shadow-xs' : 'text-muted-foreground hover:text-foreground')}
    >
      <Icon className="size-4" /> {label}
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add a job" description="Import a posting from a link, or paste its text." className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <div role="tablist" aria-label="How to add the job" className="flex gap-1 rounded-lg bg-muted p-1">
          {tab('url', 'From link', Link2)}
          {tab('paste', 'Paste text', ClipboardPaste)}
        </div>
        <form key={mode} onSubmit={submit} className="space-y-4">
          {mode === 'url' ? (
            <div className="space-y-2">
              <Label htmlFor="job-url">Job link</Label>
              <Input id="job-url" name="url" type="url" required autoFocus placeholder="https://company.com/careers/frontend-engineer" />
              <p className="text-xs text-muted-foreground">We read the public page once. Sites that need a login (like LinkedIn) usually can’t be imported: paste the text instead.</p>
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="job-title">Role</Label><Input id="job-title" name="title" required minLength={2} maxLength={200} autoFocus placeholder="Frontend Engineer" /></div>
                <div className="space-y-2"><Label htmlFor="job-company">Company</Label><Input id="job-company" name="company" required maxLength={200} placeholder="Acme" /></div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="job-desc">Job description</Label>
                <Textarea id="job-desc" name="description" required minLength={20} maxLength={50000} rows={8} placeholder="Paste the full posting: responsibilities, requirements, nice-to-haves…" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="job-loc">Location <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="job-loc" name="location" maxLength={200} placeholder="Dhaka" /></div>
                <div className="space-y-2"><Label htmlFor="job-link">Link <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="job-link" name="url" type="url" placeholder="https://…" /></div>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="remote" className="size-4 accent-[var(--primary)]" /> Remote</label>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {mode === 'url' ? 'Import' : 'Add job'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
