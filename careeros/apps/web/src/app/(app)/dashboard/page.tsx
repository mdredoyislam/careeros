'use client';

import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Skeleton } from '@/components/ui/primitives';
import { useActiveWorkspaceId } from '@/components/app-shell';

/** /dashboard is a stable post-login landing URL that forwards to the last-used workspace. */
export default function DashboardRedirect() {
  const router = useRouter();
  const id = useActiveWorkspaceId();
  React.useEffect(() => {
    if (id) router.replace(`/w/${id}`);
  }, [id, router]);
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}
      </div>
    </div>
  );
}
