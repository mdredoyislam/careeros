'use client';

import { can } from '@careeros/shared';
import { Copy, FileText, MoreHorizontal, Plus, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { ImportNewDialog } from '@/components/cv/import-dialog';
import { SOURCE_LABEL, sourceTone, TEMPLATES, type CvDetail, type CvSummary, type CvTemplate } from '@/components/cv/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/overlays';
import { Badge, Card, CardContent, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

export default function CvListPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const path = `/workspaces/${workspaceId}/cvs`;
  const { data, isLoading, mutate } = useSWR<CvSummary[]>(path);
  const canWrite = !!ws && can(ws.role, 'content.write');
  const canDelete = !!ws && can(ws.role, 'content.approve');
  const [creating, setCreating] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [importing, setImporting] = React.useState(false);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const cv = await api<CvDetail>(path, { method: 'POST', body: { title: f.get('title'), template: f.get('template') as CvTemplate } });
      await mutate();
      router.push(`/w/${workspaceId}/cv/${cv.id}`);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  async function duplicate(cv: CvSummary) {
    try {
      await api(`${path}/${cv.id}/duplicate`, { method: 'POST', body: {} });
      toast.success(`Duplicated “${cv.title}”`);
      mutate();
    } catch (e) { fail(e); }
  }

  async function remove(cv: CvSummary) {
    if (!confirm(`Delete “${cv.title}” and all ${cv.versionCount} version(s)? This can’t be undone.`)) return;
    try {
      await api(`${path}/${cv.id}`, { method: 'DELETE' });
      toast.success('CV deleted');
      mutate();
    } catch (e) { fail(e); }
  }

  return (
    <>
      <PageHeader
        title="CV builder"
        description="ATS-safe CVs with version history, scoring and job tailoring."
        actions={canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImporting(true)}><Upload /> Upload CV</Button>
            <Button onClick={() => setCreating(true)}><Plus /> New CV</Button>
          </div>
        )}
      />

      {isLoading && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>}

      {data && !data.length && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary"><FileText className="size-5" /></span>
            <div className="space-y-1">
              <p className="font-medium">No CVs yet</p>
              <p className="text-sm text-muted-foreground">{canWrite ? 'Already have a CV? Upload it and we fill in the builder. Or start from scratch.' : 'A member of this workspace hasn’t created one yet.'}</p>
            </div>
            {canWrite && (
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setImporting(true)}><Upload /> Upload your CV</Button>
                <Button variant="outline" onClick={() => setCreating(true)}><Plus /> Start blank</Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!!data?.length && (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((cv) => (
            <li key={cv.id} className="min-w-0">
              <Card className="group relative flex h-full flex-col transition hover:border-primary/40 hover:shadow-md">
                <CardContent className="flex flex-1 flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/w/${workspaceId}/cv/${cv.id}`} className="block truncate font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none">{cv.title}</Link>
                      <p className="truncate text-xs text-muted-foreground">{TEMPLATES.find((t) => t.id === cv.template)?.label ?? cv.template} · v{cv.latest?.number ?? 1} · {timeAgo(cv.updatedAt)}</p>
                    </div>
                    {(canWrite || canDelete) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="relative z-10 -mr-2 -mt-1 size-8" aria-label={`Actions for ${cv.title}`}><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {canWrite && <DropdownMenuItem onSelect={() => duplicate(cv)}><Copy /> Duplicate</DropdownMenuItem>}
                          {canDelete && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-destructive focus:text-destructive [&_svg]:!text-destructive" onSelect={() => remove(cv)}><Trash2 /> Delete</DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                  <div className="mt-auto flex items-end justify-between gap-2">
                    <div>
                      <p className="text-xs text-muted-foreground">ATS score</p>
                      <p className="text-2xl font-semibold tracking-tight tabular">{cv.latest?.atsScore ?? '—'}</p>
                    </div>
                    {cv.latest && cv.latest.source !== 'MANUAL' && <Badge tone={sourceTone(cv.latest.source)}>{SOURCE_LABEL[cv.latest.source]}</Badge>}
                  </div>
                  {cv.latest?.atsScore != null && (
                    <div className="h-1.5 overflow-hidden rounded-full bg-chart-1/15" aria-hidden>
                      <div className="h-full rounded-full bg-chart-1" style={{ width: `${cv.latest.atsScore}%` }} />
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <ImportNewDialog open={importing} onOpenChange={setImporting} path={path}
        onDone={async (cv) => { setImporting(false); await mutate(); router.push(`/w/${workspaceId}/cv/${cv.id}`); }} />

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent title="New CV" description="Start blank. You can switch templates any time.">
          <form onSubmit={create} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="cv-title">Title</Label>
              <Input id="cv-title" name="title" required maxLength={100} autoFocus placeholder="Backend Engineer CV" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cv-template">Template</Label>
              <Select id="cv-template" name="template" defaultValue="classic" className="w-full">
                {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label} — {t.hint}</option>)}
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create CV'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
