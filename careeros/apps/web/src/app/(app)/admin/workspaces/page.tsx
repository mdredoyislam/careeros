'use client';

import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { AdminTable, type Paged } from '@/components/admin-table';
import { PageHeader } from '@/components/app-shell';
import { Select } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { timeAgo } from '@/lib/utils';

interface AdminWorkspace { id: string; name: string; slug: string; plan: 'FREE' | 'PRO'; createdAt: string; owner: string | null; _count: { memberships: number } }

export default function AdminWorkspaces() {
  const [q, setQ] = React.useState('');
  const [page, setPage] = React.useState(1);
  const { data, isLoading, mutate } = useSWR<Paged<AdminWorkspace>>(`/admin/workspaces?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { keepPreviousData: true });

  async function setPlan(w: AdminWorkspace, plan: 'FREE' | 'PRO') {
    try {
      await api(`/admin/workspaces/${w.id}/plan`, { method: 'PATCH', body: { plan } });
      toast.success(`${w.name} moved to ${plan === 'PRO' ? 'Pro' : 'Free'}`);
      mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Failed');
    }
  }

  return (
    <>
      <PageHeader title="Workspaces" description="Every tenant on the platform." />
      <AdminTable
        data={data} loading={isLoading} q={q} setQ={setQ} page={page} setPage={setPage} placeholder="Search name or slug"
        columns={[
          { header: 'Workspace', cell: (w) => (
            <div className="min-w-0">
              <p className="font-medium">{w.name}</p>
              <p className="text-xs text-muted-foreground">{w.slug}</p>
            </div>
          ) },
          { header: 'Owner', cell: (w) => <span className="text-muted-foreground">{w.owner ?? '—'}</span> },
          { header: 'Members', className: 'text-right tabular', cell: (w) => w._count.memberships },
          { header: 'Created', cell: (w) => <span className="text-muted-foreground">{timeAgo(w.createdAt)}</span> },
          { header: 'Plan', className: 'text-right', cell: (w) => (
            <Select aria-label={`Plan for ${w.name}`} value={w.plan} onChange={(e) => setPlan(w, e.target.value as 'FREE' | 'PRO')} className="h-8 text-[13px]">
              <option value="FREE">Free</option>
              <option value="PRO">Pro</option>
            </Select>
          ) },
        ]}
      />
    </>
  );
}
