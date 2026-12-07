'use client';

import type { AuditRow } from '@careeros/shared';
import { Avatar } from '@/components/ui/overlays';
import { Skeleton } from '@/components/ui/primitives';
import { describeAction, timeAgo } from '@/lib/utils';

export function ActivityList({ items, loading, empty = 'No activity yet.' }: { items?: AuditRow[]; loading?: boolean; empty?: string }) {
  if (loading) return <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!items?.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ol className="space-y-1">
      {items.map((e) => (
        <li key={e.id} className="flex items-center gap-3 rounded-md px-1 py-2">
          <Avatar name={e.actor?.name ?? 'System'} className="size-7" />
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="font-medium">{e.actor?.name ?? 'System'}</span>{' '}
            <span className="text-muted-foreground">{describeAction(e.action, e.target)}</span>
          </p>
          <time dateTime={e.createdAt} title={new Date(e.createdAt).toLocaleString()} className="shrink-0 text-xs text-muted-foreground tabular">
            {timeAgo(e.createdAt)}
          </time>
        </li>
      ))}
    </ol>
  );
}
