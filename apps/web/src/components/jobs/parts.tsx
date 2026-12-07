'use client';

import { CheckCircle2, Circle, CircleDot, Send, Undo2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/primitives';
import { cn, timeAgo } from '@/lib/utils';
import { STATUS_META, SUBMIT_META, scoreTone, type AppEvent, type AppStatus, type ApplicationRow, type SubmitState } from './model';

export function StatusBadge({ status }: { status: AppStatus }) {
  const m = STATUS_META[status];
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

const ringColor = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive', outline: 'text-muted-foreground', default: 'text-muted-foreground', brand: 'text-primary' };

/** Circular 0-100 meter. The number is the label; the ring is decoration. */
export function ScoreRing({ score, size = 56 }: { score: number | null | undefined; size?: number }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, score ?? 0));
  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={score == null ? 'No match score yet' : `Match score ${v} out of 100`}>
      <svg viewBox="0 0 50 50" className="size-full -rotate-90" aria-hidden>
        <circle cx="25" cy="25" r={r} fill="none" strokeWidth="4" className="stroke-muted" />
        {score != null && <circle cx="25" cy="25" r={r} fill="none" strokeWidth="4" strokeLinecap="round" stroke="currentColor" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} className={cn('transition-[stroke-dashoffset] duration-500', ringColor[scoreTone(score)])} />}
      </svg>
      <span className="absolute text-sm font-semibold tabular">{score == null ? '–' : v}</span>
    </div>
  );
}

export function ScorePill({ score }: { score: number | null | undefined }) {
  if (score == null) return null;
  return <Badge tone={scoreTone(score)} title="Keyword match with the chosen CV">{score}% match</Badge>;
}

const eventIcon = (e: AppEvent) => {
  if (e.from === null) return Circle;
  if (e.to === 'APPROVED' || e.to === 'OFFER') return CheckCircle2;
  if (e.to === 'SUBMITTED') return Send;
  if (e.to === 'DRAFT') return Undo2;
  if (e.to === 'REJECTED' || e.to === 'WITHDRAWN') return XCircle;
  return CircleDot;
};

function eventText(e: AppEvent) {
  if (e.from === null) return 'created the application';
  if (e.from === 'PENDING_APPROVAL' && e.to === 'DRAFT') return 'sent it back for changes';
  if (e.to === 'PENDING_APPROVAL') return 'requested approval';
  if (e.to === 'APPROVED') return 'approved it';
  if (e.to === 'SUBMITTED') return 'marked it as submitted';
  return `moved it to ${STATUS_META[e.to].label.toLowerCase()}`;
}

export function Timeline({ events }: { events: AppEvent[] }) {
  return (
    <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[11px] before:w-px before:bg-border">
      {events.map((e) => {
        const Icon = eventIcon(e);
        return (
          <li key={e.id} className="relative flex gap-3">
            <span className="z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-card"><Icon className="size-3.5 text-muted-foreground" /></span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-sm"><span className="font-medium">{e.actor?.name ?? 'Someone'}</span> <span className="text-muted-foreground">{eventText(e)}</span></p>
              {e.note && <p className="mt-1 rounded-md bg-muted/60 px-2.5 py-1.5 text-sm break-words whitespace-pre-wrap">{e.note}</p>}
              <p className="mt-0.5 text-xs text-muted-foreground"><time dateTime={e.createdAt}>{timeAgo(e.createdAt)}</time></p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ApplicationCard({ a, href }: { a: ApplicationRow; href: string }) {
  return (
    <Link href={href} className="block rounded-lg border bg-card p-3 shadow-xs transition hover:border-primary/40 hover:shadow-sm focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none">
      <p className="truncate text-sm font-medium">{a.job.title}</p>
      <p className="truncate text-xs text-muted-foreground">{a.job.company}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <StatusBadge status={a.status} />
        {a.submitState && <SubmitBadge state={a.submitState} />}
        <ScorePill score={a.matchScore} />
        <span className="ml-auto text-[11px] text-muted-foreground">{timeAgo(a.updatedAt)}</span>
      </div>
    </Link>
  );
}

/** Small auto-apply badge for lists. */
export function SubmitBadge({ state }: { state: SubmitState }) {
  const m = SUBMIT_META[state];
  return <Badge tone={m.tone} data-testid="submit-state">{m.label}</Badge>;
}
