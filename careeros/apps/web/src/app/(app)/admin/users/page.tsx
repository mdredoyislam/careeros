'use client';

import { Shield } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { AdminTable, type Paged } from '@/components/admin-table';
import { PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import { timeAgo } from '@/lib/utils';

interface AdminUser {
  id: string; email: string; name: string; isSuperAdmin: boolean; status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string; lastLoginAt: string | null; _count: { memberships: number };
}

export default function AdminUsers() {
  const [q, setQ] = React.useState('');
  const [page, setPage] = React.useState(1);
  const { me } = useSession();
  const { data, isLoading, mutate } = useSWR<Paged<AdminUser>>(`/admin/users?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { keepPreviousData: true });

  async function toggle(u: AdminUser) {
    const next = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (next === 'SUSPENDED' && !confirm(`Suspend ${u.email}? They are signed out everywhere immediately.`)) return;
    try {
      await api(`/admin/users/${u.id}/status`, { method: 'PATCH', body: { status: next } });
      toast.success(`${u.email} ${next === 'SUSPENDED' ? 'suspended' : 'reactivated'}`);
      mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Failed');
    }
  }

  return (
    <>
      <PageHeader title="Users" description="Every account on the platform." />
      <AdminTable
        data={data} loading={isLoading} q={q} setQ={setQ} page={page} setPage={setPage} placeholder="Search name or email"
        columns={[
          { header: 'User', cell: (u) => (
            <div className="flex items-center gap-3">
              <Avatar name={u.name} />
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-medium">{u.name} {u.isSuperAdmin && <Shield className="size-3.5 text-primary" aria-label="Super admin" />}</p>
                <p className="truncate text-xs text-muted-foreground">{u.email}</p>
              </div>
            </div>
          ) },
          { header: 'Status', cell: (u) => <Badge tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>{u.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge> },
          { header: 'Workspaces', className: 'text-right tabular', cell: (u) => u._count.memberships },
          { header: 'Last sign-in', cell: (u) => <span className="text-muted-foreground">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'Never'}</span> },
          { header: 'Joined', cell: (u) => <span className="text-muted-foreground">{timeAgo(u.createdAt)}</span> },
          { header: 'Actions', className: 'text-right', cell: (u) => (u.isSuperAdmin || u.id === me?.user.id) ? null : (
            <Button size="sm" variant={u.status === 'ACTIVE' ? 'outline' : 'secondary'} onClick={() => toggle(u)}>
              {u.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
            </Button>
          ) },
        ]}
      />
    </>
  );
}
