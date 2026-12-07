'use client';

import { Brain, Globe, Share2, Trash2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

export interface LearningStatus {
  learn: boolean; webSearch: boolean; shareForTraining: boolean; webSearchAvailable: boolean;
  examples: Partial<Record<'COVER_LETTER' | 'POST' | 'PROPOSAL', number>>; shared: number;
}
type Key = 'learn' | 'webSearch' | 'shareForTraining';

const KIND_LABEL = { COVER_LETTER: 'cover letter', POST: 'post', PROPOSAL: 'proposal' } as const;

function Toggle({ id, icon: Icon, title, children, checked, disabled, onChange }: {
  id: string; icon: typeof Brain; title: string; children: React.ReactNode; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-3 rounded-lg border p-3">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
      <span className="min-w-0 space-y-0.5">
        <span className="flex items-center gap-1.5 text-sm font-medium"><Icon className="size-4 text-muted-foreground" aria-hidden /> {title}</span>
        <span className="block text-xs text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}

/** How the AI learns from this workspace's approved work, and whether it may look things up online. */
export function LearningCard({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const path = `/workspaces/${workspaceId}/ai-learning`;
  const { data, mutate } = useSWR<LearningStatus>(path);
  const [busy, setBusy] = React.useState(false);

  async function set(key: Key, value: boolean) {
    if (key === 'shareForTraining' && !value && data?.shared && !confirm('Stop sharing? The copies already shared from this workspace are deleted.')) return;
    setBusy(true);
    try {
      await mutate(await api<LearningStatus>(path, { method: 'PATCH', body: { [key]: value } }), { revalidate: false });
    } catch (e) { toast.error(e instanceof ApiError ? e.message : 'Could not save'); } finally { setBusy(false); }
  }
  async function forget() {
    if (!confirm('Delete every saved example from this workspace? New drafts start from scratch.')) return;
    setBusy(true);
    try {
      await mutate(await api<LearningStatus>(`${path}/forget`, { method: 'PATCH' }), { revalidate: false });
      toast.success('Examples deleted');
    } catch (e) { toast.error(e instanceof ApiError ? e.message : 'Could not delete'); } finally { setBusy(false); }
  }

  const counts = data ? Object.entries(data.examples).filter(([, n]) => n) : [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Learning</CardTitle>
        <CardDescription>Whichever model you use, drafts get better from what you approve. Facts still come only from your CV.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!data ? <Skeleton className="h-40" /> : (
          <>
            <Toggle id="ai-learn" icon={Brain} title="Learn from approved work" checked={data.learn} disabled={!canManage || busy} onChange={(v) => set('learn', v)}>
              Cover letters, posts and proposals you approve are kept as examples of your style for the next drafts. They stay in this workspace.
            </Toggle>
            <Toggle id="ai-web" icon={Globe} title="Search the web while drafting" checked={data.webSearch} disabled={!canManage || busy || !data.webSearchAvailable} onChange={(v) => set('webSearch', v)}>
              {data.webSearchAvailable
                ? 'Looks up the company or topic first, so letters and posts can mention what the company does. Search results are never used as facts about you.'
                : 'Not set up on this server: add WEB_SEARCH_URL (SearXNG) or BRAVE_SEARCH_API_KEY.'}
            </Toggle>
            <Toggle id="ai-share" icon={Share2} title="Help improve the shared model" checked={data.shareForTraining} disabled={!canManage || busy} onChange={(v) => set('shareForTraining', v)}>
              Off by default. When on, approved work with your name, email, phone and links removed may be used to fine-tune the free CareerOS model for everyone. Turn it off any time to delete what was shared.
            </Toggle>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-xs text-muted-foreground">
                {counts.length ? <>Saved examples: {counts.map(([k, n]) => `${n} ${KIND_LABEL[k as keyof typeof KIND_LABEL]}${n === 1 ? '' : 's'}`).join(', ')}</> : 'No examples yet. Approve a draft to start.'}
                {data.shared ? <> · <Badge tone="default">{data.shared} shared</Badge></> : null}
              </p>
              {canManage && counts.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={forget}><Trash2 /> Forget examples</Button>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
