'use client';

import { Check, Sparkles, X } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import type { AtsResult } from './types';

export const scoreBand = (n: number) => (n >= 80 ? 'Strong' : n >= 60 ? 'Fair' : 'Needs work');

/** One-hue meter: the filled share of a track, with the number and band as text so colour never carries meaning alone. */
export function AtsMeter({ score }: { score: number }) {
  const v = Math.max(0, Math.min(100, Math.round(score)));
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-4xl font-semibold tracking-tight tabular">{v}<span className="text-base font-normal text-muted-foreground"> / 100</span></p>
        <span className="text-sm font-medium text-muted-foreground">{scoreBand(v)}</span>
      </div>
      <div role="meter" aria-label="ATS score" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-valuetext={`${v} out of 100, ${scoreBand(v)}`}
        className="h-2.5 w-full overflow-hidden rounded-full bg-chart-1/15">
        <div className="h-full rounded-full bg-chart-1 transition-[width] duration-500" style={{ width: `${v}%` }} />
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular" aria-hidden><span>0</span><span>60</span><span>80</span><span>100</span></div>
    </div>
  );
}

export function AtsPanel({ result, loading, onRescore, jobScoped }: { result?: AtsResult; loading?: boolean; onRescore?: () => void; jobScoped?: boolean }) {
  const failing = result?.checks.filter((c) => !c.pass) ?? [];
  const passing = result?.checks.filter((c) => c.pass) ?? [];
  return (
    <Card className="min-w-0">
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>ATS readiness</CardTitle>
          <CardDescription>{jobScoped ? 'Scored against the job description' : 'Heuristic checks parsers and recruiters trip over'}</CardDescription>
        </div>
        {onRescore && <Button variant="ghost" size="sm" onClick={onRescore} disabled={loading}><Sparkles /> Rescore</Button>}
      </CardHeader>
      <CardContent className="space-y-5">
        {!result ? (
          <div className="space-y-3"><Skeleton className="h-10 w-28" /><Skeleton className="h-2.5" /><Skeleton className="h-24" /></div>
        ) : (
          <>
            <AtsMeter score={result.score} />
            {(result.keywords.found.length > 0 || result.keywords.missing.length > 0) && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Job keywords · {result.keywords.found.length} of {result.keywords.found.length + result.keywords.missing.length}</p>
                <div className="flex flex-wrap gap-1.5">
                  {result.keywords.found.map((k) => <Badge key={k} tone="success"><Check className="size-3" />{k}</Badge>)}
                  {result.keywords.missing.map((k) => <Badge key={k} tone="outline">{k}</Badge>)}
                </div>
              </div>
            )}
            <ul className="space-y-2.5" aria-label="ATS checks">
              {[...failing, ...passing].map((c) => (
                <li key={c.id} className="flex gap-2.5">
                  <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full', c.pass ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>
                    {c.pass ? <Check className="size-3" aria-label="Pass" /> : <X className="size-3" aria-label="Fix" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{c.label} <span className="font-normal text-muted-foreground tabular">· {c.weight} pts</span></p>
                    <p className="text-xs text-muted-foreground">{c.hint}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
