'use client';

import { Check, CircleDashed, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { RUN_META, STEP_LABEL, timelineSteps, type AgentStep, type RunStatus } from './model';

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const m = RUN_META[status];
  return (
    <Badge tone={m.tone} data-testid="run-status">
      {status === 'RUNNING' && <Loader2 className="size-3 animate-spin" aria-hidden />}
      {m.label}
    </Badge>
  );
}

const ICON = {
  ok: { Icon: Check, cls: 'bg-success text-white' },
  skipped: { Icon: MinusCircle, cls: 'bg-muted text-muted-foreground' },
  failed: { Icon: XCircle, cls: 'bg-destructive text-white' },
  current: { Icon: Loader2, cls: 'bg-primary text-primary-foreground [&_svg]:animate-spin' },
  pending: { Icon: CircleDashed, cls: 'bg-card text-muted-foreground border' },
} as const;

/** Vertical step timeline: what the agent did, in order, and what's still to come. */
export function StepTimeline({ steps, status }: { steps: AgentStep[]; status: RunStatus }) {
  const rows = timelineSteps(steps, status);
  return (
    <ol className="relative space-y-5" aria-label="Agent steps">
      {rows.map((r, i) => {
        const { Icon, cls } = ICON[r.state];
        return (
          <li key={r.kind} className="relative flex gap-3" data-state={r.state}>
            {i < rows.length - 1 && <span aria-hidden className="absolute top-7 bottom-[-1.25rem] left-[13px] w-px bg-border" />}
            <span className={cn('relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5', cls)}>
              <Icon aria-hidden />
            </span>
            <div className="min-w-0 pt-0.5">
              <p className={cn('text-sm font-medium', r.state === 'pending' && 'text-muted-foreground')}>
                {STEP_LABEL[r.kind] ?? r.kind}
                <span className="sr-only"> ({r.state})</span>
              </p>
              {r.message && <p className="text-sm break-words text-muted-foreground">{r.message}</p>}
              {r.state === 'current' && <p className="text-sm text-muted-foreground">Working on it…</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Monthly runs meter. The count is always printed; the bar is decoration. */
export function RunsMeter({ used, limit }: { used: number; limit: number | null }) {
  const f = limit ? Math.min(used / limit, 1) : null;
  const full = f !== null && f >= 1;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Runs this month</span>
        <span className="tabular" data-testid="runs-meter-text"><span className={cn('font-medium', full && 'text-destructive')}>{used}</span> / {limit ?? 'Unlimited'}</span>
      </div>
      <div role="meter" aria-label="Agent runs this month" aria-valuemin={0} aria-valuemax={limit ?? undefined} aria-valuenow={used} className="h-2 overflow-hidden rounded-full bg-muted">
        {f !== null && <div className="h-full rounded-full bg-chart-1 transition-[width]" style={{ width: `${Math.max(f * 100, used ? 3 : 0)}%` }} />}
      </div>
      {full && <p className="mt-1 text-xs text-destructive">Monthly limit reached. Upgrade on the Billing page for more runs.</p>}
    </div>
  );
}
