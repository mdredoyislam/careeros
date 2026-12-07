import { ChevronRight } from 'lucide-react';
import { timeAgo } from '@/lib/utils';
import { Badge } from '@/components/ui/primitives';
import { PlatformMark } from './platform-mark';
import { fmtWhen, STATUS_META, type Post } from './rules';

export function PostRow({ post, onOpen }: { post: Post; onOpen: (id: string) => void }) {
  const m = STATUS_META[post.status];
  return (
    <li>
      <button type="button" onClick={() => onOpen(post.id)} className="flex w-full min-w-0 items-start gap-3 px-4 py-3 text-left transition hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none sm:px-5">
        <PlatformMark platform={post.platform} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm break-words">{post.body}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {post.createdBy.name} · {post.scheduledFor && ['SCHEDULED', 'READY'].includes(post.status) ? fmtWhen(post.scheduledFor) : timeAgo(post.updatedAt)}
          </p>
        </div>
        <Badge tone={m.tone} className="shrink-0">{m.label}{post.status === 'SCHEDULED' && post.autoPublish ? ' · auto' : ''}</Badge>
        <ChevronRight className="mt-0.5 hidden size-4 shrink-0 text-muted-foreground sm:block" />
      </button>
    </li>
  );
}
