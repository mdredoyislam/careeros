'use client';

import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, Input, Skeleton } from '@/components/ui/primitives';

export interface Paged<T> { total: number; page: number; pageSize: number; items: T[] }

/** Shared chrome for the admin list pages: debounced search, a table, and pagination. */
export function AdminTable<T extends { id: string }>({
  data, loading, q, setQ, page, setPage, placeholder, columns,
}: {
  data?: Paged<T>; loading: boolean; q: string; setQ: (q: string) => void; page: number; setPage: (p: number) => void; placeholder: string;
  columns: { header: string; className?: string; cell: (row: T) => React.ReactNode }[];
}) {
  const [draft, setDraft] = React.useState(q);
  React.useEffect(() => {
    const t = setTimeout(() => { if (draft !== q) { setQ(draft); setPage(1); } }, 250);
    return () => clearTimeout(t);
  }, [draft, q, setQ, setPage]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b p-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} className="pl-8" aria-label={placeholder} />
        </div>
        <p className="ml-auto text-sm text-muted-foreground tabular">{data ? `${data.total.toLocaleString()} total` : ''}</p>
      </div>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              {columns.map((c) => <th key={c.header} className={`px-4 py-2.5 font-medium ${c.className ?? ''}`}>{c.header}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading && !data && Array.from({ length: 5 }, (_, i) => (
              <tr key={i}><td colSpan={columns.length} className="px-4 py-2"><Skeleton className="h-8" /></td></tr>
            ))}
            {data?.items.map((row) => (
              <tr key={row.id} className="transition-colors hover:bg-muted/40">
                {columns.map((c) => <td key={c.header} className={`px-4 py-3 ${c.className ?? ''}`}>{c.cell(row)}</td>)}
              </tr>
            ))}
            {data && !data.items.length && (
              <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-muted-foreground">No results{q ? ` for “${q}”` : ''}.</td></tr>
            )}
          </tbody>
        </table>
      </CardContent>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t p-3">
          <span className="text-sm text-muted-foreground tabular">Page {page} of {pages}</span>
          <Button variant="outline" size="icon" className="size-8" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft /></Button>
          <Button variant="outline" size="icon" className="size-8" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight /></Button>
        </div>
      )}
    </Card>
  );
}
