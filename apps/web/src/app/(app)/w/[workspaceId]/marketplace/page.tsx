'use client';

import { can } from '@careeros/shared';
import { Eye, Loader2, Search, Sparkles, Store } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { fail } from '@/components/jobs/import-dialog';
import { scoreTone } from '@/components/jobs/model';
import { looksLikeGigUrl, PLATFORM_NAME, pollMs, RUN_PHRASE, safeHttps, siteOfKind, type BrowserJob, type MarketConnections, type MarketTask, type TaskAction, type UpworkLead } from '@/components/marketplace/model';
import { AccountCard, EmptyCard, TaskRow, TaskStatusBadge, TosWarning } from '@/components/marketplace/parts';
import { ProfileSection } from '@/components/marketplace/profile-section';
import { TaskEditor } from '@/components/marketplace/task-editor';
import { Textarea } from '@/components/content/textarea';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { cn, timeAgo } from '@/lib/utils';

type Tab = 'upwork' | 'fiverr';

export default function MarketplacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const role = ws?.role;
  const canWrite = can(role, 'content.write');
  const canManage = can(role, 'connections.manage');
  const base = `/workspaces/${workspaceId}/marketplace`;
  const [job, setJob] = React.useState<{ id: string; label: string } | null>(null);
  const conns = useSWR<MarketConnections>(`${base}/connections`);
  const tasks = useSWR<MarketTask[]>(`${base}/tasks`);
  const leads = useSWR<UpworkLead[]>(`${base}/upwork/leads`);
  const interval = pollMs(tasks.data, conns.data?.items, !!job);
  React.useEffect(() => {
    if (!interval) return;
    const t = setInterval(() => { conns.mutate(); tasks.mutate(); }, interval);
    return () => clearInterval(t);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow one queued browser job (login window or search) until it settles.
  React.useEffect(() => {
    if (!job) return;
    const t = setInterval(async () => {
      try {
        const j = await api<BrowserJob>(`${base}/jobs/${job.id}`);
        if (j.state === 'completed') {
          const r = j.result as { created?: number; found?: number } | null;
          toast.success(r?.found != null ? `${job.label}: ${r.found} project${r.found === 1 ? '' : 's'}, ${r.created ?? 0} new` : `${job.label}: done`);
        } else if (j.state === 'failed') {
          toast.error(`${job.label}: ${j.error ?? 'failed'}`);
        } else return;
        setJob(null);
        conns.mutate(); leads.mutate(); tasks.mutate();
      } catch {
        setJob(null);
      }
    }, 2000);
    return () => clearInterval(t);
  }, [job, base]); // eslint-disable-line react-hooks/exhaustive-deps

  const [tab, setTab] = React.useState<Tab>('upwork');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<MarketTask | null>(null);
  const upworkConns = conns.data?.items.filter((c) => c.platform === 'UPWORK') ?? [];
  const fiverrConns = conns.data?.items.filter((c) => c.platform === 'FIVERR') ?? [];

  async function openBrowser(connectionId: string, mode: 'login' | 'fix', taskId?: string) {
    setBusy(connectionId);
    try {
      const r = await api<{ jobId: string }>(`${base}/connections/${connectionId}/browser-login`, { method: 'POST', body: { mode, taskId } });
      toast.info(mode === 'login' ? 'A Chrome window is opening. Sign in there; it closes by itself once you are in.' : 'A Chrome window is opening. Fix what the site asks, then close the window to save.');
      setJob({ id: r.jobId, label: mode === 'login' ? 'Browser sign-in' : 'Browser fix' });
      await conns.mutate();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function forget(connectionId: string) {
    if (!confirm('Forget the saved browser session? You will need to sign in again before the agent can act.')) return;
    try {
      await api(`${base}/connections/${connectionId}/browser-login`, { method: 'DELETE' });
      toast.success('Session forgotten');
      await conns.mutate();
    } catch (e) {
      fail(e);
    }
  }

  async function act(t: MarketTask, a: TaskAction) {
    if (a === 'edit') { setEditing(t); return; }
    let body: Record<string, unknown> = {};
    if (a === 'decline') body = { note: prompt('Why? (optional, shown to the author)') ?? undefined };
    if (a === 'cancel' && !confirm('Cancel this task? It will never run.')) return;
    if (a === 'run') {
      const ambiguous = t.result.ambiguous;
      const site = PLATFORM_NAME[siteOfKind(t.kind)];
      if (ambiguous && !confirm(`The last run stopped after submitting. Have you checked ${site} and confirmed it was NOT sent? Press OK only if so.`)) return;
      if (!ambiguous && !confirm(`Run now? A Chrome window will ${RUN_PHRASE[t.kind]}. This is public.`)) return;
      body = { checked: ambiguous || undefined };
    }
    const path = a === 'request' ? 'request-approval' : a;
    setBusy(t.id);
    try {
      await api(`${base}/tasks/${t.id}/${path}`, { method: 'POST', body });
      toast.success({ request: 'Sent for approval', approve: 'Approved', decline: 'Sent back to draft', cancel: 'Cancelled', run: 'Queued: the browser will start shortly' }[a]);
      await tasks.mutate();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Marketplace"
        description="Find Upwork projects, keep your Fiverr gigs and both profiles fresh through your own accounts. The agent drafts; you approve; then a real browser submits."
        actions={ws && !canWrite && <Badge tone="outline"><Eye className="size-3" /> Read-only</Badge>}
      />
      <div className="space-y-6">
        <TosWarning />

        <Card>
          <CardHeader>
            <CardTitle>Connected accounts</CardTitle>
            <CardDescription>
              Sign in once in a real Chrome window; the session is stored encrypted. Add accounts on the <Link href={`/w/${workspaceId}/connections`} className="font-medium text-primary hover:underline">Profiles page</Link>.
              {conns.data && !conns.data.gmailConnected && ' Connect Gmail there too so the agent can read login codes, or enter codes in the window yourself.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {conns.isLoading ? <Skeleton className="h-28" /> : !conns.data?.items.length ? (
              <p className="py-4 text-center text-sm text-muted-foreground">No Upwork or Fiverr accounts yet. Add one on the Profiles page.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {conns.data.items.map((c) => (
                  <AccountCard key={c.id} c={c} canManage={canManage} busy={busy === c.id} onBrowser={(mode) => openBrowser(c.id, mode)} onForget={() => forget(c.id)} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div role="tablist" aria-label="Marketplace sections" className="flex gap-1 overflow-x-auto border-b">
          {([['upwork', 'Upwork projects'], ['fiverr', 'Fiverr gigs']] as const).map(([k, label]) => (
            <button
              key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition', tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'upwork' ? (
          <UpworkTab
            base={base} canWrite={canWrite} connections={upworkConns} leads={leads.data} loading={leads.isLoading} searching={job?.label === 'Upwork search'}
            onSearch={(id) => setJob({ id, label: 'Upwork search' })}
            onDrafted={() => { tasks.mutate(); leads.mutate(); }}
          />
        ) : (
          <FiverrTab base={base} canWrite={canWrite} connections={fiverrConns} onDrafted={() => tasks.mutate()} />
        )}
        <ProfileSection
          key={tab} base={base} site={tab === 'upwork' ? 'UPWORK' : 'FIVERR'} connections={tab === 'upwork' ? upworkConns : fiverrConns}
          canWrite={canWrite} onDrafted={() => { tasks.mutate(); conns.mutate(); }}
        />

        <Card>
          <CardHeader>
            <CardTitle>Tasks</CardTitle>
            <CardDescription>Each approved task submits exactly once. Editing an approved task sends it back to Draft.</CardDescription>
          </CardHeader>
          <CardContent className="p-0 pt-3">
            {tasks.isLoading && <div className="space-y-2 p-5">{[0, 1].map((i) => <Skeleton key={i} className="h-14" />)}</div>}
            {tasks.data && !tasks.data.length && <p className="p-8 text-center text-sm text-muted-foreground">No drafts yet. Draft a proposal from a project above, a gig update, or a profile update.</p>}
            <ul className="divide-y border-t" aria-label="Marketplace tasks">
              {tasks.data?.map((t) => (
                <TaskRow
                  key={t.id} t={t} role={role} busy={busy === t.id} onAction={(a) => act(t, a)}
                  onFix={() => openBrowser(t.connectionId, 'fix', t.id)}
                  screenshotUrl={`/api${base}/tasks/${t.id}/screenshot`}
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
      <TaskEditor workspaceId={workspaceId} task={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={() => tasks.mutate()} />
    </>
  );
}

function ConnectionSelect({ id, connections, value, onChange }: { id: string; connections: MarketConnections['items']; value: string; onChange: (v: string) => void }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-full">
      {connections.map((c) => <option key={c.id} value={c.id}>{c.label}{c.session ? '' : ' (not signed in)'}</option>)}
    </Select>
  );
}

function UpworkTab({ base, canWrite, connections, leads, loading, searching, onSearch, onDrafted }: {
  base: string; canWrite: boolean; connections: MarketConnections['items']; leads?: UpworkLead[]; loading: boolean; searching: boolean;
  onSearch: (jobId: string) => void; onDrafted: () => void;
}) {
  const [conn, setConn] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const connectionId = conn || connections[0]?.id || '';

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setBusy('search');
    try {
      const r = await api<{ jobId: string; queries: string[] }>(`${base}/upwork/search`, { method: 'POST', body: { connectionId, query: query.trim() || undefined } });
      toast.info(`Searching Upwork for ${r.queries.map((q) => `“${q}”`).join(', ')}`);
      onSearch(r.jobId);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function draft(l: UpworkLead) {
    setBusy(l.id);
    try {
      await api(`${base}/tasks/proposal`, { method: 'POST', body: { leadId: l.id, connectionId: connectionId || undefined } });
      toast.success('Proposal drafted from your CV. Review it in Tasks.');
      onDrafted();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4" aria-label="Upwork projects">
      {canWrite && (
        connections.length ? (
          <Card>
            <CardContent>
              <form onSubmit={search} className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="mk-q">Search</Label>
                  <Input id="mk-q" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={120} placeholder="Leave empty to use your saved-search keywords" />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="mk-up-conn">Account</Label>
                  <ConnectionSelect id="mk-up-conn" connections={connections} value={connectionId} onChange={setConn} />
                </div>
                <Button type="submit" disabled={!!busy || searching || !connectionId}>
                  {busy === 'search' || searching ? <Loader2 className="animate-spin" /> : <Search />} Find projects
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : <EmptyCard>Add your Upwork account on the Profiles page and sign in via browser to search projects.</EmptyCard>
      )}
      {loading ? <Skeleton className="h-24" /> : !leads?.length ? (
        <EmptyCard>No Upwork projects yet. Run a search to find some.</EmptyCard>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2" aria-label="Upwork leads">
          {leads.map((l) => (
            <li key={l.id} className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <a href={safeHttps(l.url)} target="_blank" rel="noreferrer noopener" className="min-w-0 font-medium break-words hover:underline">{l.title}</a>
                <Badge tone={scoreTone(l.score)} className="tabular">{l.score == null ? 'No score' : `${l.score}%`}</Badge>
              </div>
              <p className="line-clamp-3 text-sm break-words text-muted-foreground">{l.snippet}</p>
              <div className="mt-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{l.postedAt ? `Posted ${timeAgo(l.postedAt)}` : `Found ${timeAgo(l.foundAt)}`}</span>
                <span className="ml-auto" />
                {l.task ? <TaskStatusBadge status={l.task.status} /> : canWrite && (
                  <Button size="sm" variant="outline" disabled={busy === l.id} onClick={() => draft(l)}>
                    {busy === l.id ? <Loader2 className="animate-spin" /> : <Sparkles />} Draft proposal
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FiverrTab({ base, canWrite, connections, onDrafted }: { base: string; canWrite: boolean; connections: MarketConnections['items']; onDrafted: () => void }) {
  const [conn, setConn] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const connectionId = conn || connections[0]?.id || '';
  if (!canWrite) return <EmptyCard>Your role can view gig updates but not draft them.</EmptyCard>;
  if (!connections.length) return <EmptyCard>Add your Fiverr account on the Profiles page and sign in via browser to update gigs.</EmptyCard>;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const gigUrl = String(f.get('gigUrl') ?? '').trim();
    if (!looksLikeGigUrl(gigUrl)) { toast.error('Paste your gig link from fiverr.com'); return; }
    const price = String(f.get('price') ?? '').trim();
    setBusy(true);
    try {
      await api(`${base}/tasks/gig`, { method: 'POST', body: { gigUrl, connectionId, currentText: String(f.get('currentText') ?? '').trim() || undefined, price: price ? Number(price) : undefined } });
      toast.success('Gig update drafted from your CV. Review it in Tasks.');
      form.reset();
      onDrafted();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Store className="size-4 text-primary" /> Draft a gig update</CardTitle>
        <CardDescription>New title, description and tags written from your CV facts only. It never invents reviews, clients or numbers.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="mk-gig">Gig link</Label>
              <Input id="mk-gig" name="gigUrl" type="url" required placeholder="https://www.fiverr.com/you/your-gig" />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="mk-fv-conn">Account</Label>
              <ConnectionSelect id="mk-fv-conn" connections={connections} value={connectionId} onChange={setConn} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mk-current">Current gig text (optional, keeps the focus)</Label>
            <Textarea id="mk-current" name="currentText" rows={3} maxLength={5000} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <Label htmlFor="mk-gprice">New price (USD, optional)</Label>
              <Input id="mk-gprice" name="price" type="number" min={5} step="1" inputMode="numeric" className="w-40" />
            </div>
            <Button type="submit" disabled={busy} className="ml-auto">{busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Draft gig update</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
