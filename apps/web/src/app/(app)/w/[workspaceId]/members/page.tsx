'use client';

import { can, canManageRole, ROLES, type MemberRow, type Role } from '@careeros/shared';
import { Copy, Link2, LogOut, MoreHorizontal, Trash2, UserPlus } from 'lucide-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Avatar, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/overlays';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession, useWorkspace } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

interface Invite { id: string; email: string; role: Role; expiresAt: string; createdAt: string; invitedBy: { name: string } }

const ROLE_HELP: Record<Role, string> = {
  OWNER: 'Full control, including billing and deleting the workspace',
  ADMIN: 'Manage members and approve agent actions',
  MEMBER: 'Create and edit CVs, applications and drafts',
  VIEWER: 'Read-only access',
};
const roleTone = (r: Role): 'brand' | 'success' | 'default' => (r === 'OWNER' ? 'brand' : r === 'ADMIN' ? 'success' : 'default');
const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

function InviteDialog({ open, onOpenChange, workspaceId, actorRole, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; workspaceId: string; actorRole: Role; onDone: () => void }) {
  const [link, setLink] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const roles = ROLES.filter((r) => canManageRole(actorRole, 'VIEWER', r));

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const r = await api<{ acceptPath: string }>(`/workspaces/${workspaceId}/invitations`, { method: 'POST', body: { email: f.get('email'), role: f.get('role') } });
      setLink(`${location.origin}${r.acceptPath}`);
      onDone();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setLink(null); }}>
      <DialogContent title={link ? 'Share this invite link' : 'Invite a member'} description={link ? 'We emailed them this link. You can also share it directly — it works once and expires in 7 days.' : 'They’ll join with the role you choose. You can change it later.'}>
        {link ? (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
              <Button variant="outline" size="icon" aria-label="Copy link" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success('Link copied'))}>
                <Copy />
              </Button>
            </div>
            <div className="flex justify-end"><Button onClick={() => { setLink(null); onOpenChange(false); }}>Done</Button></div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="inv-email">Email</Label>
              <Input id="inv-email" name="email" type="email" required autoFocus placeholder="mentor@example.com" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="inv-role">Role</Label>
              <Select id="inv-role" name="role" defaultValue="MEMBER" className="w-full">
                {roles.map((r) => <option key={r} value={r}>{r[0] + r.slice(1).toLowerCase()} — {ROLE_HELP[r]}</option>)}
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}><Link2 /> Create invite link</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function MembersPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const { me, refresh } = useSession();
  const members = useSWR<MemberRow[]>(`/workspaces/${workspaceId}/members`);
  const canInvite = !!ws && can(ws.role, 'members.invite');
  const invites = useSWR<Invite[]>(canInvite ? `/workspaces/${workspaceId}/invitations` : null);
  const [inviting, setInviting] = React.useState(params.get('invite') === '1');

  async function changeRole(m: MemberRow, role: Role) {
    try {
      await api(`/workspaces/${workspaceId}/members/${m.id}`, { method: 'PATCH', body: { role } });
      toast.success(`${m.user.name} is now ${role.toLowerCase()}`);
      members.mutate();
      if (m.user.id === me?.user.id) refresh();
    } catch (e) { fail(e); }
  }

  async function remove(m: MemberRow) {
    const self = m.user.id === me?.user.id;
    if (!confirm(self ? `Leave ${ws?.name}? You will lose access.` : `Remove ${m.user.name} from ${ws?.name}?`)) return;
    try {
      await api(`/workspaces/${workspaceId}/members/${m.id}`, { method: 'DELETE' });
      if (self) { await refresh(); router.replace('/dashboard'); return; }
      toast.success(`${m.user.name} removed`);
      members.mutate();
    } catch (e) { fail(e); }
  }

  async function revoke(i: Invite) {
    try {
      await api(`/workspaces/${workspaceId}/invitations/${i.id}`, { method: 'DELETE' });
      invites.mutate();
      toast.success('Invitation revoked');
    } catch (e) { fail(e); }
  }

  return (
    <>
      <PageHeader
        title="Members"
        description="Who can see and act in this workspace."
        actions={canInvite && <Button onClick={() => setInviting(true)}><UserPlus /> Invite member</Button>}
      />

      <Card>
        <CardContent className="p-0">
          <div className="hidden grid-cols-[1fr_140px_120px_44px] gap-4 border-b px-5 py-2.5 text-xs font-medium text-muted-foreground sm:grid">
            <span>Member</span><span>Role</span><span>Joined</span><span className="sr-only">Actions</span>
          </div>
          {members.isLoading && <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-11" />)}</div>}
          <ul className="divide-y">
            {members.data?.map((m) => {
              const self = m.user.id === me?.user.id;
              const manageable = !!ws && !self && canManageRole(ws.role, m.role);
              const assignable = ws ? ROLES.filter((r) => canManageRole(ws.role, m.role, r)) : [];
              return (
                <li key={m.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[1fr_140px_120px_44px]">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={m.user.name} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{m.user.name} {self && <span className="font-normal text-muted-foreground">(you)</span>}</p>
                      <p className="truncate text-xs text-muted-foreground">{m.user.email}</p>
                    </div>
                  </div>
                  <div className="col-start-1 sm:col-start-auto">
                    {manageable ? (
                      <Select aria-label={`Role for ${m.user.name}`} value={m.role} onChange={(e) => changeRole(m, e.target.value as Role)} className="h-8 text-[13px]">
                        {assignable.map((r) => <option key={r} value={r}>{r[0] + r.slice(1).toLowerCase()}</option>)}
                      </Select>
                    ) : (
                      <Badge tone={roleTone(m.role)} title={ROLE_HELP[m.role]}>{m.role[0] + m.role.slice(1).toLowerCase()}</Badge>
                    )}
                  </div>
                  <span className="hidden text-sm text-muted-foreground tabular sm:block">{timeAgo(m.joinedAt)}</span>
                  <div className="col-start-2 row-span-2 row-start-1 flex justify-end sm:col-start-auto sm:row-span-1 sm:row-start-auto">
                    {(manageable || self) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${m.user.name}`}><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem className="text-destructive focus:text-destructive [&_svg]:!text-destructive" onSelect={() => remove(m)}>
                            {self ? <><LogOut /> Leave workspace</> : <><Trash2 /> Remove from workspace</>}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {canInvite && (
        <Card className="mt-6">
          <CardHeader><CardTitle>Pending invitations</CardTitle></CardHeader>
          <CardContent>
            {!invites.data?.length ? (
              <p className="text-sm text-muted-foreground">No pending invitations.</p>
            ) : (
              <ul className="divide-y">
                {invites.data.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{i.email}</p>
                      <p className="text-xs text-muted-foreground">Invited by {i.invitedBy.name} · expires {new Date(i.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>
                    </div>
                    <Badge tone={roleTone(i.role)}>{i.role[0] + i.role.slice(1).toLowerCase()}</Badge>
                    <Button variant="ghost" size="sm" onClick={() => revoke(i)}>Revoke</Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {ws && <InviteDialog open={inviting} onOpenChange={setInviting} workspaceId={workspaceId} actorRole={ws.role} onDone={() => invites.mutate()} />}
    </>
  );
}
