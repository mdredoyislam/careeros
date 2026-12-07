'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { fmtLimit, USAGE_LABELS, usedFraction, type Usage, type UsageKey } from './platforms';

const KEYS: UsageKey[] = ['connections', 'members', 'cvs', 'applicationsPerMonth', 'postsPerMonth'];

/**
 * Plan usage as horizontal meters. One hue (--chart-1) on a muted track; the number is always
 * printed beside the bar so colour never carries meaning alone. A table view gives exact values.
 */
export function UsageMeters({ data }: { data: Usage }) {
  const [view, setView] = React.useState<'meters' | 'table'>('meters');
  const rows = KEYS.map((k) => ({ key: k, label: USAGE_LABELS[k], used: data.usage[k], limit: data.limits[k] }));

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-1 text-xs">
        {(['meters', 'table'] as const).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={`rounded-md px-2 py-1 capitalize transition ${view === v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {v}
          </button>
        ))}
      </div>

      {view === 'table' ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Resource</th><th className="px-3 py-2 text-right font-medium">Used</th><th className="px-3 py-2 text-right font-medium">Limit</th></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="px-3 py-1.5">{r.label}</td>
                  <td className="px-3 py-1.5 text-right tabular">{r.used ?? '—'}</td>
                  <td className="px-3 py-1.5 text-right tabular">{fmtLimit(r.limit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-4">
          {rows.map((r) => {
            const f = usedFraction(r.used, r.limit);
            const full = f !== null && f >= 1;
            return (
              <li key={r.key}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{r.label}</span>
                  <span className="shrink-0 tabular text-muted-foreground">
                    <span className={cn('font-medium text-foreground', full && 'text-destructive')}>{r.used ?? '—'}</span> / {fmtLimit(r.limit)}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={r.label}
                  aria-valuemin={0}
                  aria-valuemax={r.limit ?? undefined}
                  aria-valuenow={r.used ?? undefined}
                  aria-valuetext={r.used === null ? 'Not available yet' : `${r.used} of ${fmtLimit(r.limit).toLowerCase()}`}
                  className="h-2 overflow-hidden rounded-full bg-muted"
                >
                  {f !== null && <div className="h-full rounded-full bg-chart-1 transition-[width]" style={{ width: `${Math.max(f * 100, r.used ? 3 : 0)}%` }} />}
                </div>
                {r.used === null && <p className="mt-1 text-xs text-muted-foreground">Counted once this module is live.</p>}
                {full && <p className="mt-1 text-xs text-destructive">Limit reached</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
