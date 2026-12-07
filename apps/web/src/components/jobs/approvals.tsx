'use client';

import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { timeAgo } from '@/lib/utils';
import { TransitionButtons, useMailboxConnected } from './actions';
import { applyRoute, type ApplicationRow } from './model';
import { ScorePill } from './parts';

export function ApprovalsList({ workspaceId, rows, loading, onChanged }: { workspaceId: string; rows: ApplicationRow[]; loading?: boolean; onChanged: () => void }) {
  const mailbox = useMailboxConnected(workspaceId, rows.length > 0);
  if (loading) return <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div>;
  if (!rows.length) {
    return (
      <Card>
        <CardContent className="py-14 text-center">
          <ShieldCheck className="mx-auto size-6 text-success" />
          <p className="mt-3 text-sm font-medium">Nothing waiting for approval</p>
          <p className="mt-1 text-sm text-muted-foreground">When a member submits an application for review it shows up here.</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="p-0">
        <ul className="divide-y">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <Link href={`/w/${workspaceId}/jobs/applications/${a.id}`} className="block truncate text-sm font-medium hover:underline">{a.job.title}</Link>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="truncate">{a.job.company}</span><span aria-hidden>·</span><span>updated {timeAgo(a.updatedAt)}</span><ScorePill score={a.matchScore} />
                </p>
              </div>
              {/* Admins reaching this tab always hold content.approve, so these two moves are exactly what the API allows. */}
              <TransitionButtons workspaceId={workspaceId} id={a.id} status="PENDING_APPROVAL" next={['APPROVED', 'DRAFT']} onDone={onChanged} offerAutoSubmit={!!applyRoute(a.job, mailbox)}
                emailTo={applyRoute(a.job, mailbox) === 'email' ? a.job.applyEmail : null} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
