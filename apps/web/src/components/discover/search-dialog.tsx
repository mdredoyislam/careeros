'use client';

import { CalendarClock, Loader2, X } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { fail, Textarea } from '@/components/jobs/import-dialog';
import { AUTO_APPLY_SITES } from '@/components/jobs/model';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Input, Label, Select } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { addKeywords, emptySearch, MAX_BOARDS, MAX_KEYWORDS, parseBoards, SOURCE_META, SOURCES, type SavedSearch, type SearchInput, type SearchSource } from './model';

export function SearchDialog({ open, onOpenChange, workspaceId, search, preset, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; workspaceId: string; search?: SavedSearch | null;
  /** Starting values for a new search (the autopilot preset); ignored when editing. */
  preset?: SearchInput; onSaved: (s: SavedSearch) => void;
}) {
  const cvs = useSWR<{ id: string; title: string }[]>(open ? `/workspaces/${workspaceId}/cvs` : null);
  const [f, setF] = React.useState<SearchInput>(emptySearch);
  const [typed, setTyped] = React.useState('');
  const [boardsText, setBoardsText] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  // Reset whenever the dialog opens, from the search being edited or a blank form.
  React.useEffect(() => {
    if (!open) return;
    const init = search ? { ...emptySearch(), ...search } : preset ?? emptySearch();
    setF(init);
    setBoardsText(init.boards.join('\n'));
    setTyped('');
  }, [open, search, preset]);

  const set = <K extends keyof SearchInput>(k: K, v: SearchInput[K]) => setF((p) => ({ ...p, [k]: v }));
  const { boards, invalid } = parseBoards(boardsText);
  const needsBoards = f.sources.filter((s) => SOURCE_META[s].needsBoards && !boards.some((b) => b.toLowerCase().startsWith(`${SOURCE_META[s].needsBoards}:`)));
  const keywords = typed.trim() ? addKeywords(f.keywords, typed) : f.keywords;
  const problems = [
    !keywords.length && 'Add at least one keyword',
    !f.sources.length && 'Pick at least one source',
    invalid.length && `Fix the board line${invalid.length > 1 ? 's' : ''}: ${invalid.slice(0, 2).join(', ')}`,
    boards.length > MAX_BOARDS && `At most ${MAX_BOARDS} boards`,
  ].filter(Boolean) as string[];

  const toggleSource = (s: SearchSource) => set('sources', f.sources.includes(s) ? f.sources.filter((x) => x !== s) : [...f.sources, s]);
  const commitTyped = () => { if (typed.trim()) { set('keywords', addKeywords(f.keywords, typed)); setTyped(''); } };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problems.length) return toast.error(problems[0]);
    setBusy(true);
    try {
      const body = {
        name: f.name.trim() || undefined, keywords, location: f.location?.trim() || null, remoteOnly: f.remoteOnly, sources: f.sources, boards,
        cvId: f.cvId || null, minScore: f.minScore, schedule: f.schedule, autoDraft: f.autoDraft, maxDrafts: f.maxDrafts,
        autoRequestApproval: f.autoDraft && f.autoRequestApproval, autoSubmit: f.autoDraft && f.autoSubmit, autoTailor: f.autoDraft && !!f.autoTailor,
      };
      const saved = search
        ? await api<SavedSearch>(`/workspaces/${workspaceId}/saved-searches/${search.id}`, { method: 'PATCH', body })
        : await api<SavedSearch>(`/workspaces/${workspaceId}/saved-searches`, { method: 'POST', body });
      toast.success(search ? 'Search updated' : 'Search saved');
      onOpenChange(false);
      onSaved(saved);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={search ? 'Edit search' : 'New saved search'} description="We check these sources for jobs that mention your keywords." className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
        <form onSubmit={submit} className="min-w-0 space-y-5">
          <div className="space-y-2">
            <Label htmlFor="ss-name">Name <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="ss-name" value={f.name} maxLength={100} onChange={(e) => set('name', e.target.value)} placeholder="Remote React roles" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ss-kw">Keywords</Label>
            <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-card px-2 py-1.5 shadow-xs focus-within:ring-[3px] focus-within:ring-ring/40">
              {f.keywords.map((k) => (
                <span key={k} className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-primary dark:bg-primary/20">
                  <span className="truncate">{k}</span>
                  <button type="button" aria-label={`Remove ${k}`} onClick={() => set('keywords', f.keywords.filter((x) => x !== k))} className="rounded-full p-0.5 hover:bg-primary/15"><X className="size-3" /></button>
                </span>
              ))}
              <input
                id="ss-kw" value={typed} disabled={f.keywords.length >= MAX_KEYWORDS}
                onChange={(e) => (e.target.value.endsWith(',') ? (set('keywords', addKeywords(f.keywords, e.target.value)), setTyped('')) : setTyped(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitTyped(); }
                  if (e.key === 'Backspace' && !typed && f.keywords.length) set('keywords', f.keywords.slice(0, -1));
                }}
                onBlur={commitTyped}
                placeholder={f.keywords.length ? '' : 'react, typescript…'} className="min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <p className="text-xs text-muted-foreground">Press Enter or comma to add. A job matches if its title or text has any keyword. Up to {MAX_KEYWORDS}.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ss-loc">Location <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="ss-loc" value={f.location ?? ''} maxLength={100} onChange={(e) => set('location', e.target.value)} placeholder="Berlin" />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.remoteOnly} onChange={(e) => set('remoteOnly', e.target.checked)} className="size-4 accent-[var(--primary)]" /> Remote only</label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Sources</legend>
            <p className="text-xs text-muted-foreground">No logins needed: bdjobs uses its public job search, LinkedIn, Facebook and X come from public posts found by web search. Email alerts need your email connected on Profiles.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {SOURCES.map((s) => (
                <label key={s} className={cn('flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm transition', f.sources.includes(s) ? 'border-primary/50 bg-primary/5' : 'hover:bg-accent/50')}>
                  <input type="checkbox" checked={f.sources.includes(s)} onChange={() => toggleSource(s)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                  <span className="min-w-0"><span className="block font-medium">{SOURCE_META[s].label}</span><span className="block truncate text-xs text-muted-foreground">{SOURCE_META[s].hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="ss-boards">Company boards and feeds <span className="font-normal text-muted-foreground">(one per line)</span></Label>
            <Textarea id="ss-boards" rows={3} value={boardsText} onChange={(e) => setBoardsText(e.target.value)} aria-invalid={invalid.length > 0} className="font-mono text-xs" placeholder={'greenhouse:airbnb\nlever:netflix\nashby:ramp\nworkable:zego\nrss:https://example.com/jobs.rss'} />
            {invalid.length > 0
              ? <p className="text-xs text-destructive">Not recognised: {invalid.slice(0, 3).join(', ')}. Use greenhouse:&lt;board&gt;, lever:&lt;company&gt;, ashby:&lt;board&gt;, workable:&lt;account&gt; or rss:https://…</p>
              : needsBoards.length > 0
                ? <p className="text-xs text-warning">{needsBoards.map((s) => SOURCE_META[s].label).join(', ')} need{needsBoards.length === 1 ? 's' : ''} at least one line above, e.g. {SOURCE_META[needsBoards[0]].needsBoards}:acme.</p>
                : <p className="text-xs text-muted-foreground">The board token is the name in the career page URL, e.g. boards.greenhouse.io/<b>airbnb</b>, jobs.ashbyhq.com/<b>ramp</b> or apply.workable.com/<b>zego</b>.</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ss-cv">Score against</Label>
              <Select id="ss-cv" className="w-full" value={f.cvId ?? ''} onChange={(e) => set('cvId', e.target.value || null)}>
                <option value="">No CV (no scores)</option>
                {cvs.data?.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ss-min">Min score</Label>
              <Input id="ss-min" type="number" min={0} max={100} value={f.minScore} onChange={(e) => set('minScore', Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
            </div>
          </div>

          <fieldset className={cn('rounded-lg border p-3', f.schedule !== 'OFF' && 'border-primary/50 bg-primary/5')}>
            <legend className="px-1 text-sm font-medium"><CalendarClock className="mr-1 inline size-4 text-primary" aria-hidden />Search automatically</legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Search automatically">
              {([['OFF', 'Off', 'Only when I press Run'], ['DAILY', 'Daily', 'Once a day'], ['WEEKLY', 'Weekly', 'Once a week']] as const).map(([v, label, hint]) => (
                <label key={v} className={cn('flex min-w-0 cursor-pointer flex-col rounded-md border p-2 text-sm transition', f.schedule === v ? 'border-primary bg-card shadow-xs' : 'hover:bg-accent/50')}>
                  <span className="flex items-center gap-1.5"><input type="radio" name="ss-sched" value={v} checked={f.schedule === v} onChange={() => set('schedule', v)} className="size-3.5 accent-[var(--primary)]" /><span className="font-medium">{label}</span></span>
                  <span className="truncate text-xs text-muted-foreground">{hint}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {f.schedule === 'OFF'
                ? 'The agent runs this search only when you press Run.'
                : `The agent runs this search on its own ${f.schedule === 'DAILY' ? 'every day' : 'every week'}${f.autoDraft ? ' and drafts applications for the best matches' : ''}. You don't need to import anything.`}
            </p>
          </fieldset>

          <div className="rounded-lg border bg-muted/30 p-3">
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" checked={f.autoDraft} onChange={(e) => set('autoDraft', e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
              <span><span className="font-medium">Let the agent draft applications (you still approve each)</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">For leads at or above the min score. Nothing is ever sent without your approval.</span></span>
            </label>
            {f.autoDraft && (
              <div className="mt-3 space-y-3 pl-6.5">
                <div className="flex items-center gap-2 text-sm">
                  <Label htmlFor="ss-max" className="font-normal text-muted-foreground">At most</Label>
                  <Input id="ss-max" type="number" min={1} max={10} value={f.maxDrafts} onChange={(e) => set('maxDrafts', Math.max(1, Math.min(10, Number(e.target.value) || 1)))} className="w-16" />
                  <span className="text-muted-foreground">drafts per run</span>
                </div>
                <label className="flex items-start gap-2.5 text-sm">
                  <input type="checkbox" checked={!!f.autoTailor} onChange={(e) => set('autoTailor', e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                  <span><span className="font-medium">Tailor my CV for jobs that don&apos;t match well</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      For jobs scoring up to 30 points under the min score, the agent saves a new CV version for that job and uses it. It only reorders and rewords what your CV already says; it never adds skills, employers or numbers.
                    </span></span>
                </label>
                <label className="flex items-start gap-2.5 text-sm">
                  <input type="checkbox" checked={f.autoRequestApproval} onChange={(e) => set('autoRequestApproval', e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                  <span><span className="font-medium">Send drafts for approval automatically</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">Each draft goes straight to your approvers. The agent never approves: every application still needs your approval.</span></span>
                </label>
                <label className="flex items-start gap-2.5 text-sm">
                  <input type="checkbox" checked={f.autoSubmit} onChange={(e) => set('autoSubmit', e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                  <span><span className="font-medium">After I approve, apply for me (supported job sites only)</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Once an owner or admin approves an application, the agent fills in and submits the form on {AUTO_APPLY_SITES.join(', ')} job pages, or emails your CV from your connected email when the ad asks for CVs by email (common on bdjobs). It stops and asks you about questions your CV doesn&apos;t answer and CAPTCHAs. Other sites (LinkedIn, Facebook posts, company portals) you apply to by hand from the prepared application.
                    </span></span>
                </label>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || problems.length > 0}>{busy && <Loader2 className="animate-spin" />} {search ? 'Save changes' : 'Save search'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
