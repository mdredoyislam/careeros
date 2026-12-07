import { PLAN_LIMITS, type Plan, type PlanLimits } from '@careeros/shared';
import { Check, Minus } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { fmtLimit } from './platforms';

const ROWS: { key: keyof PlanLimits; label: string }[] = [
  { key: 'members', label: 'Members' },
  { key: 'cvs', label: 'CVs' },
  { key: 'applicationsPerMonth', label: 'Applications / month' },
  { key: 'postsPerMonth', label: 'Posts / month' },
  { key: 'connections', label: 'Connected profiles' },
  { key: 'savedSearches', label: 'Saved job searches' },
  { key: 'agentRunsPerMonth', label: 'Agent runs / month' },
  { key: 'autoSubmitsPerDay', label: 'Agent applications / day (after approval)' },
  { key: 'aiTailoring', label: 'Claude AI (free AI model on every plan)' },
];

function Value({ v }: { v: number | null | boolean }) {
  if (typeof v === 'boolean') return v ? <Check className="ml-auto size-4 text-success" aria-label="Included" /> : <Minus className="ml-auto size-4 text-muted-foreground" aria-label="Not included" />;
  return <span className="tabular">{fmtLimit(v)}</span>;
}

/** Free vs Pro, generated from PLAN_LIMITS so it can never drift from what the API enforces. */
export function PlanComparison({ current }: { current: Plan }) {
  const plans: Plan[] = ['FREE', 'PRO'];
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left">
            <th className="w-[44%] px-3 py-2.5 text-xs font-medium text-muted-foreground"><span className="sr-only">Feature</span></th>
            {plans.map((p) => (
              <th key={p} className={cn('px-3 py-2.5 text-right font-semibold', p === current && 'bg-primary/5')}>
                <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                  {p === 'FREE' ? 'Free' : 'Pro'}
                  {p === current && <Badge tone="brand" className="px-1.5 py-0 text-[10px]">Current</Badge>}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {ROWS.map((r) => (
            <tr key={r.key}>
              <td className="px-3 py-2 text-muted-foreground">{r.label}</td>
              {plans.map((p) => (
                <td key={p} className={cn('px-3 py-2 text-right font-medium', p === current && 'bg-primary/5')}><Value v={PLAN_LIMITS[p][r.key]} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
