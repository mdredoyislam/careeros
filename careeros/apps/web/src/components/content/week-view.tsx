'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PlatformMark } from './platform-mark';
import { startOfWeek, STATUS_META, weekBuckets, type Post } from './rules';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** 7-column grid on desktop, a day-grouped list on mobile. */
export function WeekView({ posts, onOpen, now = new Date() }: { posts: Post[]; onOpen: (id: string) => void; now?: Date }) {
  const [offset, setOffset] = React.useState(0);
  const start = startOfWeek(now);
  start.setDate(start.getDate() + offset * 7);
  const days = weekBuckets(posts, start);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(start); end.setDate(end.getDate() + 6);
  const range = `${start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const total = days.reduce((n, d) => n + d.items.length, 0);

  const Item = ({ p }: { p: Post }) => (
    <button type="button" onClick={() => onOpen(p.id)} className="flex w-full min-w-0 items-start gap-2 rounded-md border bg-card p-2 text-left text-xs transition hover:border-primary/50">
      <PlatformMark platform={p.platform} className="size-4 text-[9px]" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium tabular">{time(p.scheduledFor!)} <span className={cn('font-normal', p.status === 'READY' ? 'text-success' : 'text-muted-foreground')}>· {STATUS_META[p.status].label}</span></span>
        <span className="line-clamp-2 break-words text-muted-foreground">{p.body}</span>
      </span>
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium tabular" aria-live="polite">{range}</p>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Previous week" onClick={() => setOffset((o) => o - 1)}><ChevronLeft /></Button>
          <Button variant="outline" size="sm" onClick={() => setOffset(0)} disabled={offset === 0}>This week</Button>
          <Button variant="ghost" size="icon" className="size-8" aria-label="Next week" onClick={() => setOffset((o) => o + 1)}><ChevronRight /></Button>
        </div>
      </div>

      <div className="hidden grid-cols-7 gap-2 md:grid" data-testid="week-grid">
        {days.map(({ day, items }) => (
          <div key={day.toISOString()} className={cn('min-h-36 min-w-0 rounded-lg border bg-muted/30 p-2', day.getTime() === today && 'border-primary/50 bg-primary/5')}>
            <p className="mb-2 text-xs font-medium text-muted-foreground">{day.toLocaleDateString('en-GB', { weekday: 'short' })} <span className={cn('tabular', day.getTime() === today && 'text-primary')}>{day.getDate()}</span></p>
            <div className="space-y-1.5">{items.map((p) => <Item key={p.id} p={p} />)}</div>
          </div>
        ))}
      </div>

      <ul className="space-y-3 md:hidden" data-testid="week-list">
        {days.filter((d) => d.items.length).map(({ day, items }) => (
          <li key={day.toISOString()}>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">{day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</p>
            <div className="space-y-1.5">{items.map((p) => <Item key={p.id} p={p} />)}</div>
          </li>
        ))}
      </ul>
      {total === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing scheduled this week.</p>}
    </div>
  );
}
