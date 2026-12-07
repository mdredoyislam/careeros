'use client';

import { Loader2, Send, Sparkles, UserRound } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { Textarea } from '@/components/content/textarea';
import { fail } from '@/components/jobs/import-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { looksLikeFiverrProfile, skillDiff, wordDiff, type MarketConnection, type MarketPlatform, type MarketTask, type ProfileBefore, type ProfileSuggestion } from './model';

const splitSkills = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Word-level before/after: removed words struck through, added words highlighted. */
export function TextDiff({ label, before, after }: { label: string; before?: string | null; after?: string | null }) {
  const a = after ?? '';
  if (!a && !before) return null;
  const parts = before ? wordDiff(before, a) : [{ kind: 'add' as const, text: a }];
  return (
    <div className="space-y-1" data-testid={`diff-${label.toLowerCase().replace(/\s+/g, '-')}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}{!before && <span className="font-normal"> (paste your current text above to compare)</span>}</p>
      <p className="rounded-md border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap">
        {parts.map((p, i) => p.kind === 'same' ? <span key={i}>{p.text}</span>
          : p.kind === 'add' ? <ins key={i} className="rounded-sm bg-success/15 text-[color-mix(in_oklch,var(--success),black_30%)] no-underline dark:text-success">{p.text}</ins>
          : <del key={i} className="rounded-sm bg-destructive/10 text-destructive">{p.text}</del>)}
      </p>
    </div>
  );
}

export function SkillsDiff({ before, after }: { before?: string[] | null; after?: string[] | null }) {
  if (!after?.length) return null;
  const d = skillDiff(before ?? [], after);
  const chip = (s: string, k: 'kept' | 'added' | 'removed') => (
    <li key={`${k}-${s}`} className={cn('rounded-full border px-2 py-0.5 text-xs', k === 'added' && 'border-success/40 bg-success/10', k === 'removed' && 'border-destructive/30 bg-destructive/10 text-destructive line-through')}>
      {k === 'added' ? '+ ' : k === 'removed' ? '− ' : ''}{s}
    </li>
  );
  return (
    <div className="space-y-1" data-testid="diff-skills">
      <p className="text-xs font-medium text-muted-foreground">Skills</p>
      <ul className="flex flex-wrap gap-1.5" aria-label="Skills changes">
        {d.kept.map((s) => chip(s, 'kept'))}{d.added.map((s) => chip(s, 'added'))}{before?.length ? d.removed.map((s) => chip(s, 'removed')) : null}
      </ul>
    </div>
  );
}

/** The full before/after for one profile change. Only fields being set are shown; the rest stay as they are on the site. */
export function ProfileDiff({ site, before, after }: {
  site: MarketPlatform; before: ProfileBefore | null | undefined;
  after: { title?: string | null; overview?: string | null; description?: string | null; skills?: string[] | null; hourlyRate?: number | null };
}) {
  const b = before ?? {};
  return (
    <div className="space-y-3" aria-label="Before and after">
      {site === 'UPWORK' ? (
        <>
          <TextDiff label="Title" before={b.title} after={after.title} />
          <TextDiff label="Overview" before={b.overview} after={after.overview} />
          {after.hourlyRate != null && <TextDiff label="Hourly rate" before={b.hourlyRate != null ? `$${b.hourlyRate}/hr` : null} after={`$${after.hourlyRate}/hr`} />}
        </>
      ) : <TextDiff label="Description" before={b.description} after={after.description} />}
      <SkillsDiff before={b.skills} after={after.skills} />
    </div>
  );
}

/**
 * "Profile" on each tab: the current CV-based suggestion with a before/after preview. Drafting creates a normal task;
 * it still needs an owner/admin approval and a Run before anything changes on the site.
 */
export function ProfileSection({ base, site, connections, canWrite, onDrafted }: {
  base: string; site: MarketPlatform; connections: MarketConnection[]; canWrite: boolean; onDrafted: () => void;
}) {
  const [conn, setConn] = React.useState('');
  const connectionId = conn || connections[0]?.id || '';
  const sug = useSWR<ProfileSuggestion>(connectionId ? `${base}/profile-suggestion?connectionId=${connectionId}` : null);
  const [current, setCurrent] = React.useState({ title: '', overview: '', description: '', skills: '', hourlyRate: '' });
  const [profileUrl, setProfileUrl] = React.useState('');
  const [rate, setRate] = React.useState('');
  const [busy, setBusy] = React.useState<null | 'draft' | 'request'>(null);
  const name = site === 'UPWORK' ? 'Upwork' : 'Fiverr';
  if (!connections.length) return null;

  const s = sug.data?.site === site ? sug.data.suggestion : null;
  const before: ProfileBefore = {
    title: current.title.trim() || undefined, overview: current.overview.trim() || undefined, description: current.description.trim() || undefined,
    skills: splitSkills(current.skills).length ? splitSkills(current.skills) : undefined, hourlyRate: current.hourlyRate ? Number(current.hourlyRate) : undefined,
  };
  const after = s ? { ...s, hourlyRate: site === 'UPWORK' && rate ? Number(rate) : null } : null;
  const empty = s && !('title' in s ? s.title || s.overview : s.description) && !s.skills.length;

  async function draft(request: boolean) {
    if (site === 'FIVERR' && !looksLikeFiverrProfile(profileUrl)) { toast.error('Paste your Fiverr profile link (fiverr.com/<your username>)'); return; }
    setBusy(request ? 'request' : 'draft');
    try {
      const t = await api<MarketTask>(`${base}/tasks/profile`, {
        method: 'POST',
        body: {
          connectionId, profileUrl: profileUrl.trim() || undefined, hourlyRate: site === 'UPWORK' && rate ? Number(rate) : undefined,
          current: Object.values(before).some((v) => v !== undefined) ? before : undefined,
        },
      });
      if (request) await api(`${base}/tasks/${t.id}/request-approval`, { method: 'POST', body: {} });
      toast.success(request ? 'Profile update sent for approval. Nothing changes on the site until it is approved and run.' : 'Profile update drafted. Review it in Tasks.');
      onDrafted();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card aria-label={`${name} profile`}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><UserRound className="size-4 text-primary" /> Profile</CardTitle>
        <CardDescription>
          A {name} profile written from your CV facts only. It never adds clients, reviews or numbers your CV lacks. At most one profile update per account per day.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`mk-pf-url-${site}`}>{site === 'UPWORK' ? 'Profile link (optional)' : 'Profile link'}</Label>
            <Input
              id={`mk-pf-url-${site}`} type="url" value={profileUrl} onChange={(e) => setProfileUrl(e.target.value)} maxLength={300}
              placeholder={site === 'UPWORK' ? 'https://www.upwork.com/freelancers/~01…' : 'https://www.fiverr.com/your_username'}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`mk-pf-conn-${site}`}>Account</Label>
            <Select id={`mk-pf-conn-${site}`} value={connectionId} onChange={(e) => setConn(e.target.value)} className="w-full">
              {connections.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          </div>
        </div>

        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">What your profile says now (optional, for the comparison)</summary>
          <p className="mt-1 text-xs text-muted-foreground">Only used for the preview below. It is not sent to the site or to the AI.</p>
          <div className="mt-3 space-y-3">
            {site === 'UPWORK' && (
              <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                <div className="min-w-0 space-y-1"><Label htmlFor="mk-pf-ctitle">Title</Label><Input id="mk-pf-ctitle" value={current.title} maxLength={200} onChange={(e) => setCurrent({ ...current, title: e.target.value })} /></div>
                <div className="min-w-0 space-y-1"><Label htmlFor="mk-pf-crate">Hourly rate</Label><Input id="mk-pf-crate" type="number" min={0} value={current.hourlyRate} onChange={(e) => setCurrent({ ...current, hourlyRate: e.target.value })} /></div>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor={`mk-pf-ctext-${site}`}>{site === 'UPWORK' ? 'Overview' : 'Description'}</Label>
              <Textarea
                id={`mk-pf-ctext-${site}`} rows={3} maxLength={5000} value={site === 'UPWORK' ? current.overview : current.description}
                onChange={(e) => setCurrent({ ...current, [site === 'UPWORK' ? 'overview' : 'description']: e.target.value })}
              />
            </div>
            <div className="space-y-1"><Label htmlFor={`mk-pf-cskills-${site}`}>Skills (comma separated)</Label><Input id={`mk-pf-cskills-${site}`} value={current.skills} onChange={(e) => setCurrent({ ...current, skills: e.target.value })} /></div>
          </div>
        </details>

        {site === 'UPWORK' && (
          <div className="space-y-2">
            <Label htmlFor="mk-pf-rate">New hourly rate (USD, optional; the agent never picks one)</Label>
            <Input id="mk-pf-rate" type="number" min={3} max={1000} step="1" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} className="w-40" />
          </div>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Suggested from your CV</p>
          {sug.isLoading ? <Skeleton className="h-32" /> : sug.error ? (
            <p className="text-sm text-muted-foreground">{(sug.error as Error).message || 'Could not build a suggestion.'}</p>
          ) : empty ? (
            <p className="text-sm text-muted-foreground">Your CV has no headline, summary or skills yet, so there is nothing to suggest.</p>
          ) : after && <ProfileDiff site={site} before={before} after={after} />}
        </div>

        {canWrite && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={!!busy || !s || !!empty} onClick={() => draft(false)}>
              {busy === 'draft' ? <Loader2 className="animate-spin" /> : <Sparkles />} Save as draft
            </Button>
            <Button disabled={!!busy || !s || !!empty} onClick={() => draft(true)}>
              {busy === 'request' ? <Loader2 className="animate-spin" /> : <Send />} Request approval
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
