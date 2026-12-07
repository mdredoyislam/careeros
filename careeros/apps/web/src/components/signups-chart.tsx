'use client';

import * as React from 'react';

export interface DayCount { date: string; count: number }

const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * Single-series daily column chart. One hue (--chart-1), 4px rounded tops anchored to the baseline,
 * 2px gaps between columns, recessive grid, hover tooltip on a full-height hit target,
 * and a table view for screen readers and anyone who wants exact numbers.
 */
export function SignupsChart({ data, height = 180 }: { data: DayCount[]; height?: number }) {
  const [hover, setHover] = React.useState<number | null>(null);
  const [view, setView] = React.useState<'chart' | 'table'>('chart');
  const max = Math.max(1, ...data.map((d) => d.count));
  const nice = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const ticks = [0, nice / 2, nice];
  const total = data.reduce((s, d) => s + d.count, 0);
  const peak = data.reduce((best, d, i) => (d.count > (data[best]?.count ?? -1) ? i : best), 0);

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-1 text-xs">
        {(['chart', 'table'] as const).map((v) => (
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
        <div className="max-h-[220px] overflow-y-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Day</th><th className="px-3 py-2 text-right font-medium">Signups</th></tr>
            </thead>
            <tbody className="divide-y">
              {data.map((d) => (
                <tr key={d.date}><td className="px-3 py-1.5">{fmtDay(d.date)}</td><td className="px-3 py-1.5 text-right tabular">{d.count}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <figure aria-label={`Signups per day, last ${data.length} days: ${total} total`} className="relative">
          <div className="relative flex" style={{ height }}>
            <div className="flex w-7 shrink-0 flex-col-reverse justify-between pb-0 text-[11px] text-muted-foreground tabular">
              {ticks.map((t) => <span key={t} className="-translate-y-1/2 leading-none first:translate-y-0">{t}</span>)}
            </div>
            <div className="relative flex-1">
              {ticks.map((t) => (
                <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? 'border-border' : 'border-dashed border-border/60'}`} style={{ bottom: `${(t / nice) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
                {data.map((d, i) => (
                  <div
                    key={d.date}
                    className="relative flex h-full flex-1 cursor-default items-end"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    tabIndex={0}
                    aria-label={`${fmtDay(d.date)}: ${d.count} signups`}
                  >
                    <div
                      className="w-full rounded-t-[4px] bg-chart-1 transition-opacity"
                      style={{ height: d.count ? `max(${(d.count / nice) * 100}%, 3px)` : 0, opacity: hover === null || hover === i ? 1 : 0.45 }}
                    />
                    {i === peak && d.count > 0 && hover === null && (
                      <span className="absolute left-1/2 -translate-x-1/2 text-[11px] font-medium text-foreground tabular" style={{ bottom: `calc(${(d.count / nice) * 100}% + 4px)` }}>
                        {d.count}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              {hover !== null && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute z-10 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md"
                  style={{
                    left: `${((hover + 0.5) / data.length) * 100}%`,
                    bottom: `calc(${(data[hover].count / nice) * 100}% + 10px)`,
                    // Keep the tooltip inside the plot at either edge.
                    transform: `translateX(${hover < data.length * 0.2 ? '-15%' : hover > data.length * 0.8 ? '-85%' : '-50%'})`,
                  }}
                >
                  <p className="text-muted-foreground">{fmtDay(data[hover].date)}</p>
                  <p className="font-semibold tabular">{data[hover].count} signup{data[hover].count === 1 ? '' : 's'}</p>
                </div>
              )}
            </div>
          </div>
          <div className="mt-2 flex justify-between pl-7 text-[11px] text-muted-foreground">
            <span>{data[0] && fmtDay(data[0].date)}</span>
            <span>{data.at(-1) && fmtDay(data.at(-1)!.date)}</span>
          </div>
        </figure>
      )}
    </div>
  );
}
