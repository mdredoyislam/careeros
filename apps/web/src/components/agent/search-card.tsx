'use client';

import { Bot, CalendarClock, FileText, Loader2, Play, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent } from '@/components/ui/primitives';
import { timeAgo } from '@/lib/utils';
import { AUTO_LABEL, SCHEDULE_LABEL, type SavedSearch } from './model';

export function SearchCard({ search, canRun, busy, active, onRun }: { search: SavedSearch; canRun: boolean; busy: boolean; active: boolean; onRun: () => void }) {
  return (
    <Card className="flex min-w-0 flex-col">
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium">{search.name}</p>
            <p className="truncate text-xs text-muted-foreground">{search.keywords.join(', ') || 'Any role'}{search.location ? ` · ${search.location}` : ''}{search.remoteOnly ? ' · Remote' : ''}</p>
          </div>
          <Badge tone={search.schedule === 'OFF' ? 'outline' : 'brand'} className="shrink-0" title={AUTO_LABEL[search.schedule]}><CalendarClock className="size-3" aria-hidden /> {search.schedule === 'OFF' ? SCHEDULE_LABEL.OFF : `Auto · ${SCHEDULE_LABEL[search.schedule]}`}</Badge>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {search.autoDraft && search.cvId
            ? <Badge tone="success"><FileText className="size-3" aria-hidden /> Drafts up to {search.maxDrafts}</Badge>
            : <Badge tone="outline">Finds leads only</Badge>}
          {search.autoDraft && search.cvId && search.autoRequestApproval && <Badge tone="brand"><Send className="size-3" aria-hidden /> Sends for approval</Badge>}
          {search.autoDraft && search.cvId && search.autoSubmit && <Badge tone="brand"><Bot className="size-3" aria-hidden /> Applies after approval</Badge>}
          <Badge tone="outline">Score {search.minScore}+</Badge>
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <span className="truncate text-xs text-muted-foreground">{AUTO_LABEL[search.schedule]} · {search.lastRunAt ? `last run ${timeAgo(search.lastRunAt)}` : 'never run'}</span>
          {canRun && (
            <Button size="sm" disabled={busy || active} onClick={onRun}>
              {busy || active ? <Loader2 className="animate-spin" /> : <Play />} {active ? 'Running' : 'Run agent'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
