'use client';

import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/primitives';
import { useSession } from '@/lib/session';

/** UI gate only. The API enforces super-admin on every /api/admin route independently. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { me, loading } = useSession();
  if (loading || !me) return <Skeleton className="h-64" />;
  if (!me.user.isSuperAdmin) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <ShieldAlert className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-4 text-lg font-semibold">Super admins only</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your account doesn’t have access to the platform console.</p>
        <Button asChild variant="outline" className="mt-6"><Link href="/dashboard">Back to dashboard</Link></Button>
      </div>
    );
  }
  return children;
}
