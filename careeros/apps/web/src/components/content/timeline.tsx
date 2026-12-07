import { STATUS_META, type PostEvent } from './rules';
import { cn, timeAgo } from '@/lib/utils';

const dot: Record<string, string> = {
  success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive', brand: 'bg-primary', default: 'bg-muted-foreground/50', outline: 'bg-border',
};

export function Timeline({ events }: { events: PostEvent[] }) {
  if (!events.length) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return (
    <ol className="relative space-y-4 border-l pl-5" aria-label="Post timeline">
      {events.map((e) => {
        const m = STATUS_META[e.to];
        return (
          <li key={e.id} className="relative">
            <span className={cn('absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card', dot[m.tone])} />
            <p className="text-sm"><span className="font-medium">{m.label}</span> <span className="text-muted-foreground">· {e.actor?.name ?? 'Scheduler'}</span></p>
            {e.note && <p className="text-sm break-words text-muted-foreground">{e.note}</p>}
            <time className="text-xs text-muted-foreground tabular" dateTime={e.createdAt} title={new Date(e.createdAt).toLocaleString()}>{timeAgo(e.createdAt)}</time>
          </li>
        );
      })}
    </ol>
  );
}
