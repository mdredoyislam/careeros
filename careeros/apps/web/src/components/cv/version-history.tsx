'use client';

import { History } from 'lucide-react';
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { cn, timeAgo } from '@/lib/utils';
import { SOURCE_LABEL, sourceTone, type VersionBrief } from './types';

export function VersionHistory({ versions, selected, onSelect }: { versions?: VersionBrief[]; selected?: number; onSelect: (n: number) => void }) {
  return (
    <Card className="min-w-0">
      <CardHeader><CardTitle className="flex items-center gap-2"><History className="size-4 text-muted-foreground" /> Version history</CardTitle></CardHeader>
      <CardContent className="p-2">
        {!versions ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : (
          <ul className="max-h-80 space-y-0.5 overflow-y-auto" aria-label="Versions">
            {versions.map((v, i) => (
              <li key={v.id}>
                <button type="button" onClick={() => onSelect(v.number)} aria-current={selected === v.number ? 'true' : undefined}
                  className={cn('flex w-full min-w-0 items-center gap-3 rounded-md px-3 py-2 text-left transition hover:bg-accent', selected === v.number && 'bg-primary/10 hover:bg-primary/10')}>
                  <span className="w-8 shrink-0 text-sm font-medium tabular">v{v.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{v.note || v.jobTitle || (i === 0 ? 'Latest' : 'Saved')}</span>
                    <span className="block truncate text-xs text-muted-foreground">{v.createdBy?.name ? `${v.createdBy.name} · ` : ''}{timeAgo(v.createdAt)}</span>
                  </span>
                  {v.source !== 'MANUAL' && <Badge tone={sourceTone(v.source)}>{SOURCE_LABEL[v.source]}</Badge>}
                  {v.atsScore != null && <span className="w-7 shrink-0 text-right text-xs text-muted-foreground tabular" title="ATS score">{v.atsScore}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
