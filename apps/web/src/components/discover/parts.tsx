'use client';

import { Bookmark, CalendarClock, ExternalLink, FileInput, Globe2, Loader2, Mail, MapPin, MoreHorizontal, Pencil, Play, Trash2, X } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { cn, timeAgo } from '@/lib/utils';
import { safeHref, scoreTone, SOURCE_META, type Lead, type SavedSearch } from './model';

export function ScoreBadge({ score }: { score: number | null }) {
  return (
    <Badge tone={scoreTone(score)} className="tabular" title={score == null ? 'Pick a CV on the search to score leads' : `${score}% of the job's keywords appear in your CV`}>
      {score == null ? 'No score' : `${score}% match`}
    </Badge>
  );
}

const SCHEDULE_LABEL = { OFF: 'Manual', DAILY: 'Daily', WEEKLY: 'Weekly' } as const;

export function SearchCard({ s, canWrite, running, onRun, onEdit, onDelete, active, onSelect }: {
  s: SavedSearch; canWrite: boolean; running: boolean; onRun: () => void; onEdit: () => void; onDelete: () => void; active: boolean; onSelect: () => void;
}) {
  return (
    <li className={cn('flex min-w-0 flex-col rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition', active && 'border-primary/50 ring-1 ring-primary/20')}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <button type="button" onClick={onSelect} className="min-w-0 text-left" aria-pressed={active} aria-label={`Show leads from ${s.name}`}>
          <p className="truncate font-medium">{s.name}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{s.sources.map((x) => SOURCE_META[x]?.label ?? x).join(' · ')}</p>
        </button>
        {canWrite && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="-mt-1 -mr-2 size-8 shrink-0" aria-label={`More for ${s.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
              <DropdownMenuItem onSelect={onDelete} className="text-destructive focus:text-destructive [&_svg]:text-destructive"><Trash2 /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {s.keywords.slice(0, 4).map((k) => <Badge key={k} tone="outline" className="max-w-full truncate">{k}</Badge>)}
        {s.keywords.length > 4 && <Badge tone="outline">+{s.keywords.length - 4}</Badge>}
        {s.remoteOnly && <Badge tone="brand">Remote</Badge>}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" />
          <span className="truncate">{SCHEDULE_LABEL[s.schedule]} · {s.lastRunAt ? `ran ${timeAgo(s.lastRunAt)}` : 'never run'}</span>
        </p>
        {canWrite && <Button size="sm" variant="outline" onClick={onRun} disabled={running}>{running ? <Loader2 className="animate-spin" /> : <Play />} Run now</Button>}
      </div>
    </li>
  );
}

export function LeadCard({ lead, canWrite, busy, onStatus, onImport, onOpenJob }: {
  lead: Lead; canWrite: boolean; busy: boolean; onStatus: (s: 'SAVED' | 'DISMISSED') => void; onImport: () => void; onOpenJob: (jobId: string) => void;
}) {
  const href = safeHref(lead.url);
  const meta = SOURCE_META[lead.source] as (typeof SOURCE_META)[keyof typeof SOURCE_META] | undefined;
  return (
    <li className="min-w-0 rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          {/* External text is rendered as plain text only: React escapes it, and no HTML is ever injected. */}
          <p className="font-medium break-words">{lead.title}</p>
          <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span className="truncate">{lead.company}</span>
            {lead.location && <><span aria-hidden>·</span><MapPin className="size-3.5 shrink-0" /><span className="max-w-full truncate">{lead.location}</span></>}
          </p>
        </div>
        <ScoreBadge score={lead.score} />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <Badge tone="default">{meta?.label ?? lead.source}</Badge>
        {lead.remote && <Badge tone="brand"><Globe2 className="size-3" /> Remote</Badge>}
        {lead.applyEmail && <Badge tone="outline" title={`The ad asks for CVs at ${lead.applyEmail}`}><Mail className="size-3" /> Apply by email</Badge>}
        {lead.status === 'SAVED' && <Badge tone="warning"><Bookmark className="size-3" /> Saved</Badge>}
        {lead.status === 'DISMISSED' && <Badge tone="outline">Dismissed</Badge>}
        {lead.status === 'IMPORTED' && <Badge tone="success">In applications</Badge>}
      </div>
      {lead.snippet && <p className="mt-2.5 line-clamp-3 text-sm break-words whitespace-pre-line text-muted-foreground">{lead.snippet}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-muted-foreground">Found {timeAgo(lead.foundAt)}{lead.search ? ` · ${lead.search.name}` : ''}</span>
        {href && <Button asChild size="sm" variant="ghost"><a href={href} target="_blank" rel={meta?.follow ? 'noopener' : 'noopener noreferrer nofollow'}><ExternalLink /> {meta?.credit ? `Posting on ${meta.label}` : 'Posting'}</a></Button>}
        {lead.status === 'IMPORTED' && lead.jobId ? (
          <Button size="sm" variant="outline" onClick={() => onOpenJob(lead.jobId!)}>Open job</Button>
        ) : canWrite && (
          <>
            {lead.status !== 'DISMISSED' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStatus('DISMISSED')}><X /> Dismiss</Button>}
            {lead.status !== 'SAVED' && <Button size="sm" variant="outline" disabled={busy} onClick={() => onStatus('SAVED')}><Bookmark /> Save</Button>}
            <Button size="sm" disabled={busy} onClick={onImport}>{busy ? <Loader2 className="animate-spin" /> : <FileInput />} Import to Applications</Button>
          </>
        )}
      </div>
    </li>
  );
}
