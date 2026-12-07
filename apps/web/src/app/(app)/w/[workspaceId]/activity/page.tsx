'use client';

import type { AuditRow } from '@careeros/shared';
import { can } from '@careeros/shared';
import { Lock } from 'lucide-react';
import { useParams } from 'next/navigation';
import useSWRInfinite from 'swr/infinite';
import { ActivityList } from '@/components/activity-list';
import { PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/primitives';
import { useWorkspace } from '@/lib/session';

interface Page { items: AuditRow[]; nextCursor: string | null }

export default function ActivityPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const allowed = !!ws && can(ws.role, 'audit.read');
  const { data, size, setSize, isLoading, isValidating } = useSWRInfinite<Page>((i, prev: Page | null) => {
    if (!allowed || (prev && !prev.nextCursor)) return null;
    return `/workspaces/${workspaceId}/audit${prev?.nextCursor ? `?cursor=${prev.nextCursor}` : ''}`;
  });
  const items = data?.flatMap((p) => p.items);
  const more = data?.at(-1)?.nextCursor;

  return (
    <>
      <PageHeader title="Activity" description="Every change made in this workspace, newest first." />
      <Card>
        <CardContent>
          {ws && !allowed ? (
            <div className="py-10 text-center">
              <Lock className="mx-auto size-6 text-muted-foreground" />
              <p className="mt-3 text-sm text-muted-foreground">Only owners and admins can see the activity log.</p>
            </div>
          ) : (
            <>
              <ActivityList items={items} loading={isLoading || !ws} />
              {more && (
                <div className="mt-4 flex justify-center">
                  <Button variant="outline" size="sm" disabled={isValidating} onClick={() => setSize(size + 1)}>Load more</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
