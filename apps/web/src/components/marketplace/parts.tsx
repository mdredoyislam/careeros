'use client';

import { AlertTriangle, ExternalLink, Globe, Loader2, LogIn, Trash2, Wrench } from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent } from '@/components/ui/primitives';
import { cn, timeAgo } from '@/lib/utils';
import { can, type Role } from '@careeros/shared';
import { KIND_LABEL, PLATFORM_NAME, safeHttps, sessionAction, siteOfKind, TASK_META, taskActions, taskTarget, type MarketConnection, type MarketTask, type TaskAction, type TaskStatus } from './model';

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const m = TASK_META[status];
  return (
    <Badge tone={m.tone} data-testid="task-status">
      {status === 'RUNNING' && <Loader2 className="size-3 animate-spin" aria-hidden />}
      {m.label}
    </Badge>
  );
}

/** Shown on the page at all times: the user accepted this risk, but it must stay visible. */
export function TosWarning() {
  return (
    <div role="note" data-testid="tos-warning" className="flex gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">Upwork and Fiverr terms restrict automated use of their sites.</p>
        <p className="text-muted-foreground">
          This drives a real Chrome window on your own account, slowly and only after an owner or admin approves each action. Even so, the sites
          may flag or restrict your account. It never solves CAPTCHAs or hides that it is automated: when a site asks for a human, it stops and asks you.
        </p>
      </div>
    </div>
  );
}

function MeterLine({ label, m }: { label: string; m?: { used: number; limit: number } }) {
  if (!m) return null;
  const full = m.used >= m.limit;
  return (
    <span className={cn('tabular', full && 'font-medium text-destructive')}>{label} {m.used}/{m.limit} today</span>
  );
}

export function AccountCard({ c, canManage, busy, onBrowser, onForget }: {
  c: MarketConnection; canManage: boolean; busy: boolean; onBrowser: (mode: 'login' | 'fix') => void; onForget: () => void;
}) {
  const action = sessionAction(c);
  const opening = !!c.browserJob || busy;
  const status = c.session ? (c.status === 'NEEDS_ATTENTION' ? { label: 'Needs attention', tone: 'warning' as const } : { label: 'Signed in', tone: 'success' as const }) : { label: 'Not signed in', tone: 'outline' as const };
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]" data-testid={`account-${c.id}`}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{c.label}</p>
          <p className="truncate text-xs text-muted-foreground">{PLATFORM_NAME[c.platform]}{c.username ? ` · ${c.username}` : ''}</p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{c.session?.lastUsedAt ? `Last used ${timeAgo(c.session.lastUsedAt)}` : 'Never used'}</span>
        <MeterLine label="Proposals" m={c.usage.proposals} />
        <MeterLine label="Searches" m={c.usage.searches} />
        <MeterLine label="Gig updates" m={c.usage.gigUpdates} />
        <MeterLine label="Profile" m={c.usage.profileUpdates} />
      </div>
      {c.browserJob && <p className="text-xs text-primary" role="status"><Globe className="mr-1 inline size-3" aria-hidden />A Chrome window is open on the API machine. Finish there, then close it.</p>}
      {canManage && (
        <div className="mt-auto flex flex-wrap gap-2">
          <Button size="sm" variant={c.session ? 'outline' : 'default'} disabled={opening || c.status === 'DISABLED'} onClick={() => onBrowser(action.mode)}>
            {opening ? <Loader2 className="animate-spin" /> : c.session ? <Wrench /> : <LogIn />} {action.label}
          </Button>
          {c.session && (
            <Button size="sm" variant="ghost" onClick={onForget} disabled={opening}>
              <Trash2 /> Forget session
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

const ACTION_LABEL: Record<TaskAction, string> = { edit: 'Edit', request: 'Request approval', approve: 'Approve', decline: 'Decline', cancel: 'Cancel', run: 'Run' };

export function TaskRow({ t, role, busy, onAction, onFix, screenshotUrl }: {
  t: MarketTask; role: Role | undefined; busy: boolean; onAction: (a: TaskAction) => void; onFix: () => void; screenshotUrl: string;
}) {
  const actions = taskActions(t, role);
  const url = safeHttps(t.result.url);
  const target = taskTarget(t);
  return (
    <li className="space-y-2 px-4 py-3 sm:px-5" data-testid={`task-${t.id}`}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{t.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {KIND_LABEL[t.kind]} · {t.connection?.label ?? 'Removed account'} · {t.createdBy?.name ?? 'Someone'} · {timeAgo(t.createdAt)}
            {t.approvedBy && ` · approved by ${t.approvedBy.name}`}
          </p>
        </div>
        <TaskStatusBadge status={t.status} />
      </div>
      {t.error && (
        <p className={cn('rounded-md px-3 py-2 text-xs', t.status === 'NEEDS_USER' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')} data-testid="task-message">
          {t.error}
        </p>
      )}
      {t.status === 'DONE' && (
        <p className="text-xs text-muted-foreground">
          {t.result.alreadySubmitted ? 'Already submitted on the site; nothing new was sent.' : t.kind === 'UPWORK_PROPOSAL' ? 'Submitted.' : 'Saved on the site.'}{' '}
          {url && <a href={url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">View <ExternalLink className="size-3" /></a>}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((a) => (
          <Button key={a} size="sm" variant={a === 'approve' || a === 'run' ? 'default' : a === 'decline' || a === 'cancel' ? 'ghost' : 'outline'} disabled={busy} onClick={() => onAction(a)}>
            {a === 'run' && t.status !== 'APPROVED' ? 'Retry' : ACTION_LABEL[a]}
          </Button>
        ))}
        {t.status === 'NEEDS_USER' && can(role, 'connections.manage') && <Button size="sm" variant="outline" onClick={onFix} disabled={busy}><Wrench /> Open browser to fix</Button>}
        {t.result.hasScreenshot && <a href={screenshotUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline">Screenshot</a>}
        {safeHttps(target) && <a href={safeHttps(target)} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">Open on {PLATFORM_NAME[siteOfKind(t.kind)]} <ExternalLink className="size-3" /></a>}
      </div>
    </li>
  );
}

export function EmptyCard({ children }: { children: React.ReactNode }) {
  return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">{children}</CardContent></Card>;
}
