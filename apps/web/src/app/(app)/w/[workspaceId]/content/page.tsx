'use client';

import { can } from '@careeros/shared';
import { CalendarDays, Eye, Inbox, ListChecks, PenSquare } from 'lucide-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { Composer } from '@/components/content/composer';
import { PostDialog } from '@/components/content/post-dialog';
import { PostRow } from '@/components/content/post-list';
import type { Post } from '@/components/content/rules';
import { WeekView } from '@/components/content/week-view';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { useSession, useWorkspace } from '@/lib/session';
import { cn } from '@/lib/utils';

type Tab = 'compose' | 'posts' | 'approvals' | 'schedule';

export default function ContentPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const ws = useWorkspace(workspaceId);
  const { me } = useSession();
  const posts = useSWR<Post[]>(`/workspaces/${workspaceId}/posts`);
  const canWrite = !!ws && can(ws.role, 'content.write');
  const canApprove = !!ws && can(ws.role, 'content.approve');
  const [tab, setTab] = React.useState<Tab | null>(null);
  const active: Tab = tab ?? (canWrite ? 'compose' : 'posts');
  const open = params.get('post');
  const setOpen = (id: string | null) => router.replace(id ? `?post=${id}` : '?', { scroll: false });

  const pending = posts.data?.filter((p) => p.status === 'PENDING_APPROVAL') ?? [];
  const tabs: { id: Tab; label: string; icon: typeof PenSquare; count?: number; show: boolean }[] = [
    { id: 'compose', label: 'Compose', icon: PenSquare, show: canWrite },
    { id: 'posts', label: 'Posts', icon: ListChecks, show: true },
    { id: 'approvals', label: 'Approvals', icon: Inbox, count: pending.length, show: canApprove },
    { id: 'schedule', label: 'Schedule', icon: CalendarDays, show: true },
  ];

  const list = (items: Post[] | undefined, empty: string) => (
    <Card>
      <CardContent className="p-0">
        {posts.isLoading && <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
        {!posts.isLoading && !items?.length && <p className="p-8 text-center text-sm text-muted-foreground">{empty}</p>}
        <ul className="divide-y">{items?.map((p) => <PostRow key={p.id} post={p} onOpen={setOpen} />)}</ul>
      </CardContent>
    </Card>
  );

  return (
    <>
      <PageHeader
        title="Content studio"
        description="Draft posts for LinkedIn, X and Facebook, get them approved and schedule a reminder to publish."
        actions={ws && !canWrite && <Badge tone="outline"><Eye className="size-3" /> Read-only</Badge>}
      />

      <div role="tablist" aria-label="Content sections" className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0">
        {tabs.filter((t) => t.show).map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium text-muted-foreground transition hover:text-foreground',
              active === t.id && 'border-primary text-foreground',
            )}
          >
            <t.icon className="size-4" /> {t.label}
            {!!t.count && <Badge tone="warning" className="px-1.5">{t.count}</Badge>}
          </button>
        ))}
      </div>

      {active === 'compose' && canWrite && <Composer workspaceId={workspaceId} author={me?.user.name ?? 'You'} onSaved={(p) => { posts.mutate(); setOpen(p.id); }} />}
      {active === 'posts' && list(posts.data, canWrite ? 'No posts yet. Compose your first one.' : 'No posts yet.')}
      {active === 'approvals' && canApprove && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Posts waiting for your review. Only admins and owners can approve.</p>
          {list(pending, 'Nothing waiting for approval.')}
        </div>
      )}
      {active === 'schedule' && (
        <Card>
          <CardHeader>
            <CardTitle>This week</CardTitle>
            <CardDescription>When a post is due, it’s marked ready and the approver gets an email with the text to post.</CardDescription>
          </CardHeader>
          <CardContent>
            {posts.isLoading ? <Skeleton className="h-40" /> : <WeekView posts={posts.data ?? []} onOpen={setOpen} />}
          </CardContent>
        </Card>
      )}

      <PostDialog workspaceId={workspaceId} postId={open} role={ws?.role} onOpenChange={(o) => !o && setOpen(null)} onChanged={() => posts.mutate()} />
    </>
  );
}
