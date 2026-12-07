'use client';

import { Radar } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWRInfinite from 'swr/infinite';
import { fail } from '@/components/jobs/import-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { LeadCard } from './parts';
import { SOURCE_META, SOURCES, type Lead, type LeadPage, type LeadStatus, type SearchSource } from './model';

export function EmptyLeads({ hasSearches }: { hasSearches: boolean }) {
  return (
    <Card>
      <CardContent className="py-12 text-center">
        <Radar className="mx-auto size-6 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">{hasSearches ? 'No leads here yet' : 'Find jobs while you sleep'}</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          {hasSearches ? 'Run a saved search, or loosen the filters above. ' : 'Create a saved search with a few keywords. '}
          bdjobs, LinkedIn, Facebook, X, Remotive and Arbeitnow need no login or setup. Add company boards or an RSS job feed for targeted roles.
        </p>
      </CardContent>
    </Card>
  );
}

export function LeadFeed({ workspaceId, canWrite, searchId, hasSearches, refreshKey }: { workspaceId: string; canWrite: boolean; searchId?: string; hasSearches: boolean; refreshKey: number }) {
  const router = useRouter();
  const [status, setStatus] = React.useState<'' | LeadStatus>('');
  const [minScore, setMinScore] = React.useState('');
  const [source, setSource] = React.useState<'' | SearchSource>('');
  const [busy, setBusy] = React.useState<string | null>(null);

  const qs = (cursor?: string | null) => {
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (minScore) p.set('minScore', minScore);
    if (source) p.set('source', source);
    if (searchId) p.set('searchId', searchId);
    if (cursor) p.set('cursor', cursor);
    const s = p.toString();
    return `/workspaces/${workspaceId}/leads${s ? `?${s}` : ''}`;
  };
  const pages = useSWRInfinite<LeadPage>((i, prev: LeadPage | null) => (i > 0 && !prev?.nextCursor ? null : qs(i ? prev!.nextCursor : null)));
  const { mutate } = pages;
  React.useEffect(() => { if (refreshKey) mutate(); }, [refreshKey, mutate]);

  const leads = pages.data?.flatMap((p) => p.items) ?? [];
  const more = !!pages.data?.at(-1)?.nextCursor;

  async function act(lead: Lead, fn: () => Promise<void>) {
    setBusy(lead.id);
    try { await fn(); } catch (e) { fail(e); } finally { setBusy(null); }
  }
  const onStatus = (lead: Lead, s: 'SAVED' | 'DISMISSED') => act(lead, async () => {
    await api(`/workspaces/${workspaceId}/leads/${lead.id}`, { method: 'PATCH', body: { status: s } });
    toast.success(s === 'SAVED' ? 'Saved for later' : 'Dismissed. It won’t come back on future runs.');
    await mutate();
  });
  const onImport = (lead: Lead) => act(lead, async () => {
    const job = await api<{ id: string }>(`/workspaces/${workspaceId}/leads/${lead.id}/import`, { method: 'POST' });
    toast.success('Added to Applications');
    router.push(`/w/${workspaceId}/jobs/${job.id}`);
  });

  return (
    <section aria-label="Leads" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[15px] font-semibold">Leads</h2>
        <Label htmlFor="lf-status" className="sr-only">Status</Label>
        <Select id="lf-status" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus | '')} className="w-[8.5rem]">
          <option value="">Active</option><option value="NEW">New</option><option value="SAVED">Saved</option><option value="IMPORTED">Imported</option><option value="DISMISSED">Dismissed</option>
        </Select>
        <Label htmlFor="lf-source" className="sr-only">Source</Label>
        <Select id="lf-source" value={source} onChange={(e) => setSource(e.target.value as SearchSource | '')} className="w-[8.5rem]">
          <option value="">All sources</option>
          {SOURCES.map((s) => <option key={s} value={s}>{SOURCE_META[s].label}</option>)}
        </Select>
        <Label htmlFor="lf-min" className="sr-only">Minimum score</Label>
        <Select id="lf-min" value={minScore} onChange={(e) => setMinScore(e.target.value)} className="w-[8.5rem]">
          <option value="">Any score</option><option value="60">60%+</option><option value="70">70%+</option><option value="80">80%+</option>
        </Select>
      </div>
      {pages.isLoading ? (
        <div className="grid gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : !leads.length ? (
        <EmptyLeads hasSearches={hasSearches} />
      ) : (
        <>
          <ul className="grid gap-3">
            {leads.map((l) => <LeadCard key={l.id} lead={l} canWrite={canWrite} busy={busy === l.id} onStatus={(s) => onStatus(l, s)} onImport={() => onImport(l)} onOpenJob={(id) => router.push(`/w/${workspaceId}/jobs/${id}`)} />)}
          </ul>
          {more && <div className="mt-4 text-center"><Button variant="outline" disabled={pages.isValidating} onClick={() => pages.setSize(pages.size + 1)}>Load more</Button></div>}
        </>
      )}
    </section>
  );
}
