'use client';

import { can } from '@careeros/shared';
import { useParams, useRouter } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Input, Label, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession, useWorkspace } from '@/lib/session';

export default function SettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const { refresh, me } = useSession();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  if (!ws) return <Skeleton className="h-64" />;
  const editable = can(ws.role, 'workspace.update');
  const deletable = can(ws.role, 'workspace.delete');
  const ownedCount = me?.workspaces.filter((w) => w.role === 'OWNER').length ?? 0;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/workspaces/${workspaceId}`, { method: 'PATCH', body: { name: new FormData(e.currentTarget).get('name') } });
      await refresh();
      toast.success('Workspace updated');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function destroy() {
    if (prompt(`Type the workspace name to delete it permanently:\n${ws!.name}`) !== ws!.name) return;
    try {
      await api(`/workspaces/${workspaceId}`, { method: 'DELETE' });
      try { localStorage.removeItem('cos.ws'); } catch { /* storage blocked */ }
      await refresh();
      toast.success('Workspace deleted');
      router.replace('/dashboard');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not delete');
    }
  }

  return (
    <>
      <PageHeader title="Settings" description="Workspace details and plan." />
      <div className="max-w-2xl space-y-6">
        <Card>
          <form onSubmit={save}>
            <CardHeader>
              <CardTitle>General</CardTitle>
              <CardDescription>{editable ? 'Visible to everyone in this workspace.' : 'Only owners and admins can change these.'}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="ws-name">Workspace name</Label>
                <Input id="ws-name" name="name" defaultValue={ws.name} key={ws.name} required minLength={2} maxLength={60} disabled={!editable} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ws-slug">URL slug</Label>
                <Input id="ws-slug" value={ws.slug} readOnly disabled />
              </div>
            </CardContent>
            {editable && (
              <CardFooter className="justify-end"><Button type="submit" disabled={busy}>Save changes</Button></CardFooter>
            )}
          </form>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Plan</CardTitle>
            <CardDescription>Free runs the agent on your schedule with daily limits. Pro adds higher limits and premium AI models.</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Current plan</span>
              <Badge tone={ws.plan === 'PRO' ? 'brand' : 'default'}>{ws.plan === 'PRO' ? 'Pro' : 'Free'}</Badge>
            </div>
            <Button variant="outline" disabled title="Billing arrives in a later phase">Upgrade</Button>
          </CardContent>
        </Card>

        {deletable && (
          <Card className="border-destructive/30">
            <CardHeader>
              <CardTitle className="text-destructive">Delete workspace</CardTitle>
              <CardDescription>Permanently removes the workspace, its members and its history. This cannot be undone.</CardDescription>
            </CardHeader>
            <CardFooter className="justify-between gap-4 border-destructive/20">
              <p className="text-xs text-muted-foreground">{ownedCount <= 1 ? 'You can’t delete your only workspace.' : ''}</p>
              <Button variant="destructive" onClick={destroy} disabled={ownedCount <= 1}>Delete workspace</Button>
            </CardFooter>
          </Card>
        )}
      </div>
    </>
  );
}
