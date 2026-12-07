'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Input, Label } from '@/components/ui/primitives';
import { Textarea } from '@/components/content/textarea';
import { fail } from '@/components/jobs/import-dialog';
import { api } from '@/lib/api';
import { isProposal, siteOfKind, type MarketTask, type ProfileBefore } from './model';
import { ProfileDiff } from './profile-section';

/** Edit a draft. Saving any change sends an approved task back to Draft: it needs a fresh approval. */
export function TaskEditor({ workspaceId, task, onOpenChange, onSaved }: { workspaceId: string; task: MarketTask | null; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [busy, setBusy] = React.useState(false);
  if (!task) return null;
  const proposal = isProposal(task);
  const profile = task.kind === 'UPWORK_PROFILE_UPDATE' ? 'UPWORK' : task.kind === 'FIVERR_PROFILE_UPDATE' ? 'FIVERR' : null;
  const p = task.payload as unknown as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v ? Number(v) : null; };
    const skills = String(f.get('skills') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const body = profile === 'UPWORK'
      ? { title: String(f.get('title') ?? '').trim() || undefined, overview: String(f.get('overview') ?? '').trim() || undefined, skills, hourlyRate: num('hourlyRate') }
      : profile === 'FIVERR'
        ? { description: String(f.get('description') ?? '').trim() || undefined, skills }
        : proposal
      ? { coverLetter: String(f.get('coverLetter') ?? ''), rate: num('rate') ?? undefined, answers: String(f.get('answers') ?? '').split(/\n-{3,}\n/).map((s) => s.trim()).filter(Boolean) }
      : {
        title: String(f.get('title') ?? '').trim() || undefined, description: String(f.get('description') ?? '').trim() || undefined,
        tags: String(f.get('tags') ?? '').split(',').map((s) => s.trim()).filter(Boolean), price: num('price') ?? undefined,
      };
    setBusy(true);
    try {
      await api(`/workspaces/${workspaceId}/marketplace/tasks/${task!.id}`, { method: 'PATCH', body });
      onSaved();
      onOpenChange(false);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!task} onOpenChange={onOpenChange}>
      <DialogContent title={profile ? 'Edit profile update' : proposal ? 'Edit proposal' : 'Edit gig update'} description={task.approvedBy ? 'Saving changes sends this back to Draft. It will need approval again.' : 'Only facts from your CV. Nothing is sent until an owner or admin approves it.'}>
        <form onSubmit={submit} className="space-y-4">
          {typeof p.guardNote === 'string' && p.guardNote && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Fact check: {p.guardNote}</p>}
          {profile && (
            <div className="rounded-md border p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Before and after (saved draft)</p>
              <ProfileDiff site={siteOfKind(task.kind)} before={p.before as ProfileBefore | null} after={p as never} />
            </div>
          )}
          {profile === 'UPWORK' ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="mk-pf-title">Profile title</Label>
                <Input id="mk-pf-title" name="title" minLength={5} maxLength={70} defaultValue={String(p.title ?? '')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mk-pf-overview">Overview</Label>
                <Textarea id="mk-pf-overview" name="overview" rows={8} minLength={100} maxLength={3000} defaultValue={String(p.overview ?? '')} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="mk-pf-skills">Skills (comma separated, max 15)</Label>
                  <Input id="mk-pf-skills" name="skills" defaultValue={list(p.skills).join(', ')} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mk-pf-rate">Hourly rate (USD, optional)</Label>
                  <Input id="mk-pf-rate" name="hourlyRate" type="number" min={3} max={1000} step="1" inputMode="numeric" defaultValue={p.hourlyRate == null ? '' : String(p.hourlyRate)} />
                </div>
              </div>
            </>
          ) : profile === 'FIVERR' ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="mk-pf-desc">Profile description</Label>
                <Textarea id="mk-pf-desc" name="description" rows={6} minLength={30} maxLength={600} defaultValue={String(p.description ?? '')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mk-pf-fskills">Skills (comma separated, max 10)</Label>
                <Input id="mk-pf-fskills" name="skills" defaultValue={list(p.skills).join(', ')} />
              </div>
            </>
          ) : proposal ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="mk-cover">Cover letter</Label>
                <Textarea id="mk-cover" name="coverLetter" rows={10} minLength={50} maxLength={5000} required defaultValue={String(p.coverLetter ?? '')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mk-rate">Rate (USD, optional)</Label>
                <Input id="mk-rate" name="rate" type="number" min={1} step="0.01" inputMode="decimal" defaultValue={p.rate == null ? '' : String(p.rate)} className="sm:max-w-40" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mk-answers">Screening answers (optional, separate with a line of ---)</Label>
                <Textarea id="mk-answers" name="answers" rows={4} defaultValue={((p.answers as string[] | undefined) ?? []).join('\n---\n')} />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="mk-title">Gig title</Label>
                <Input id="mk-title" name="title" minLength={15} maxLength={80} defaultValue={String(p.title ?? '')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mk-desc">Description</Label>
                <Textarea id="mk-desc" name="description" rows={8} minLength={120} maxLength={1200} defaultValue={String(p.description ?? '')} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="mk-tags">Tags (comma separated, max 5)</Label>
                  <Input id="mk-tags" name="tags" defaultValue={((p.tags as string[] | null) ?? []).join(', ')} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mk-price">Price (USD, optional)</Label>
                  <Input id="mk-price" name="price" type="number" min={5} step="1" inputMode="numeric" defaultValue={p.price == null ? '' : String(p.price)} />
                </div>
              </div>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Save draft</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
