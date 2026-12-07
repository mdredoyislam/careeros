'use client';

import { can } from '@careeros/shared';
import { Plus } from 'lucide-react';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { AutopilotGuide } from '@/components/discover/autopilot-guide';
import { LeadFeed } from '@/components/discover/lead-feed';
import { autopilotSearch, runToast, type RunSummary, type SavedSearch, type SearchInput } from '@/components/discover/model';
import { SearchCard } from '@/components/discover/parts';
import { SearchDialog } from '@/components/discover/search-dialog';
import { fail } from '@/components/jobs/import-dialog';
import { Button } from '@/components/ui/button';
import { Badge, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/session';

interface Usage { plan: string; limits: { savedSearches?: number | null }; usage: { savedSearches?: number | null } }

export default function DiscoverPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const canWrite = can(ws?.role, 'content.write');
  const searches = useSWR<SavedSearch[]>(`/workspaces/${workspaceId}/saved-searches`);
  const usage = useSWR<Usage>(`/workspaces/${workspaceId}/billing/usage`);
  const [editing, setEditing] = React.useState<SavedSearch | null | undefined>(undefined); // undefined = closed, null = new
  const [preset, setPreset] = React.useState<SearchInput | undefined>();
  const [running, setRunning] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<string | undefined>();
  const [refreshKey, setRefreshKey] = React.useState(0);

  // Usage may not count searches yet; the list is the source of truth for how many exist.
  const used = usage.data?.usage.savedSearches ?? searches.data?.length ?? 0;
  const limit = usage.data?.limits.savedSearches;
  const atLimit = limit != null && used >= limit;

  async function run(s: SavedSearch) {
    setRunning(s.id);
    try {
      const r = await api<RunSummary>(`/workspaces/${workspaceId}/saved-searches/${s.id}/run`, { method: 'POST' });
      const t = runToast(r);
      (t.tone === 'success' ? toast.success : toast.warning)(t.title, { description: t.description });
      await searches.mutate();
      setRefreshKey((k) => k + 1);
    } catch (e) {
      fail(e);
    } finally {
      setRunning(null);
    }
  }

  async function remove(s: SavedSearch) {
    if (!confirm(`Delete “${s.name}”? Its leads stay in the feed.`)) return;
    try {
      await api(`/workspaces/${workspaceId}/saved-searches/${s.id}`, { method: 'DELETE' });
      if (selected === s.id) setSelected(undefined);
      await searches.mutate();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <>
      <PageHeader
        title="Discover"
        description="Saved searches scan bdjobs, LinkedIn, Facebook, X and more for you. Review the leads, or let autopilot draft applications for your approval."
        actions={canWrite && (
          <Button onClick={() => { setPreset(undefined); setEditing(null); }} disabled={atLimit} title={atLimit ? 'Upgrade to Pro for more saved searches' : undefined}><Plus /> New search</Button>
        )}
      />

      <AutopilotGuide
        workspaceId={workspaceId} searches={searches.data} canWrite={canWrite && !atLimit}
        onStart={() => { setPreset(autopilotSearch()); setEditing(null); }}
      />

      <section aria-label="Saved searches" className="mb-8 min-w-0">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-[15px] font-semibold">Saved searches</h2>
          {limit !== undefined && <Badge tone={atLimit ? 'warning' : 'outline'} className="tabular">{used} / {limit ?? '∞'} used</Badge>}
          {selected && <Button size="sm" variant="link" className="ml-auto h-auto px-0" onClick={() => setSelected(undefined)}>Show all leads</Button>}
        </div>
        {searches.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1].map((i) => <Skeleton key={i} className="h-36" />)}</div>
        ) : !searches.data?.length ? (
          <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
            No saved searches yet.{canWrite && <> <Button variant="link" className="h-auto p-0" onClick={() => setEditing(null)}>Create one</Button> to start finding jobs.</>}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {searches.data.map((s) => (
              <SearchCard
                key={s.id} s={s} canWrite={canWrite} running={running === s.id} active={selected === s.id}
                onSelect={() => setSelected(selected === s.id ? undefined : s.id)} onRun={() => run(s)} onEdit={() => setEditing(s)} onDelete={() => remove(s)}
              />
            ))}
          </ul>
        )}
        {atLimit && canWrite && <p className="mt-2 text-xs text-muted-foreground">Your plan’s saved-search limit is reached. Upgrade to Pro for up to 20.</p>}
      </section>

      <LeadFeed workspaceId={workspaceId} canWrite={canWrite} searchId={selected} hasSearches={!!searches.data?.length} refreshKey={refreshKey} />

      {canWrite && (
        <SearchDialog
          open={editing !== undefined} onOpenChange={(o) => !o && setEditing(undefined)} workspaceId={workspaceId} search={editing} preset={preset}
          onSaved={() => searches.mutate()}
        />
      )}
    </>
  );
}
