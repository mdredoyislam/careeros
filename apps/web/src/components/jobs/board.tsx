'use client';

import { BriefcaseBusiness } from 'lucide-react';
import { Skeleton } from '@/components/ui/primitives';
import { BOARD, groupByColumn, type ApplicationRow } from './model';
import { ApplicationCard } from './parts';

/** Kanban on desktop; on phones a single list grouped by stage (six columns don't fit 390px). */
export function ApplicationBoard({ rows, loading, hrefFor }: { rows?: ApplicationRow[]; loading?: boolean; hrefFor: (id: string) => string }) {
  if (loading || !rows) return <div className="grid gap-3 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>;
  if (!rows.length) {
    return (
      <div className="rounded-xl border border-dashed py-14 text-center">
        <BriefcaseBusiness className="mx-auto size-6 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">No applications yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Open a job and choose “Prepare application”.</p>
      </div>
    );
  }
  const cols = groupByColumn(rows);
  return (
    <>
      <div className="hidden gap-3 lg:grid lg:grid-cols-6" data-testid="board">
        {BOARD.map((c) => (
          <section key={c.key} aria-label={c.label} className="flex min-w-0 flex-col rounded-xl bg-muted/50 p-2">
            <h3 className="flex items-center justify-between px-1.5 pt-1 pb-2 text-xs font-medium text-muted-foreground">
              {c.label}<span className="tabular">{cols[c.key].length}</span>
            </h3>
            <div className="space-y-2">{cols[c.key].map((a) => <ApplicationCard key={a.id} a={a} href={hrefFor(a.id)} />)}</div>
          </section>
        ))}
      </div>
      <div className="space-y-5 lg:hidden" data-testid="list">
        {BOARD.filter((c) => cols[c.key].length).map((c) => (
          <section key={c.key} aria-label={c.label}>
            <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">{c.label}<span className="tabular">· {cols[c.key].length}</span></h3>
            <div className="space-y-2">{cols[c.key].map((a) => <ApplicationCard key={a.id} a={a} href={hrefFor(a.id)} />)}</div>
          </section>
        ))}
      </div>
    </>
  );
}
