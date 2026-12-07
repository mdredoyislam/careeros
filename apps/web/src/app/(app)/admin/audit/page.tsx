'use client';

import type { AuditRow } from '@careeros/shared';
import * as React from 'react';
import useSWR from 'swr';
import { ActivityList } from '@/components/activity-list';
import { PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/primitives';

export default function AdminAudit() {
  const [page, setPage] = React.useState(1);
  const { data, isLoading } = useSWR<AuditRow[]>(`/admin/audit?page=${page}`, { keepPreviousData: true });
  return (
    <>
      <PageHeader title="Audit log" description="Platform-wide security and admin events, newest first." />
      <Card>
        <CardContent>
          <ActivityList items={data} loading={isLoading} />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
            <Button variant="outline" size="sm" disabled={(data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>Older</Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
