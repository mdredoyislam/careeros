'use client';

import { Check, Rocket } from 'lucide-react';
import Link from 'next/link';
import useSWR from 'swr';
import type { Connection } from '@/components/connections/platforms';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import type { SavedSearch } from './model';

interface Step { title: string; body: string; done?: boolean; href?: string; cta?: string }

/**
 * The autopilot in five steps, each with its live state, so "connected but no jobs" never happens silently:
 * finding jobs needs no login, and every application waits in Approvals until a person approves it.
 */
export function AutopilotGuide({ workspaceId, searches, canWrite, onStart }: {
  workspaceId: string; searches: SavedSearch[] | undefined; canWrite: boolean; onStart: () => void;
}) {
  const cvs = useSWR<{ id: string }[]>(`/workspaces/${workspaceId}/cvs`);
  const conns = useSWR<Connection[]>(`/workspaces/${workspaceId}/connections`);
  const apps = useSWR<{ status: string }[]>(`/workspaces/${workspaceId}/applications`);
  const w = `/w/${workspaceId}`;
  const mailbox = conns.data?.some((c) => c.platform === 'EMAIL' && c.status === 'CONNECTED');
  const auto = searches?.some((s) => s.autoDraft && s.schedule !== 'OFF');
  const pending = apps.data?.filter((a) => a.status === 'PENDING_APPROVAL').length ?? 0;

  const steps: Step[] = [
    { title: 'Your CV', body: 'The agent matches jobs against it and writes from its facts only.', done: !!cvs.data?.length, href: `${w}/cv`, cta: 'Open CV builder' },
    {
      title: 'Search bdjobs, LinkedIn, Facebook, X',
      body: 'A saved search runs daily. No logins needed: bdjobs has a public search, the others come from public posts.',
      done: !!auto,
    },
    { title: 'Weak match? CV tailored', body: 'For a near match the agent saves a CV version for that job, reworded from what your CV already says.' },
    { title: 'You approve', body: pending ? `${pending} application${pending === 1 ? '' : 's'} waiting for you.` : 'Each draft waits in Approvals. Nothing is sent until you approve it.', href: `${w}/jobs?tab=approvals`, cta: 'Open approvals' },
    {
      title: 'Applied for you',
      body: mailbox ? 'Email ads get your CV from your mailbox; supported job forms are filled in. Others you open and apply by hand.' : 'Connect your email so ads asking for CVs by email can be applied to for you.',
      done: !!mailbox, href: mailbox ? undefined : `${w}/connections`, cta: 'Connect email',
    },
  ];

  return (
    <Card className="mb-8">
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold">How autopilot works</h2>
            <p className="text-sm text-muted-foreground">Jobs land in the feed below. Drafts land in Applications, waiting for your approval.</p>
          </div>
          {canWrite && !auto && <Button onClick={onStart}><Rocket /> Start autopilot</Button>}
        </div>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-2.5 rounded-lg border p-3">
              <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular', s.done && 'border-transparent bg-[var(--primary)] text-[var(--primary-foreground)]')}>
                {s.done ? <Check className="size-3.5" aria-label="Done" /> : i + 1}
              </span>
              <span className="min-w-0 space-y-1">
                <span className="block text-sm font-medium">{s.title}</span>
                <span className="block text-xs text-muted-foreground">{s.body}</span>
                {s.href && s.cta && <Link href={s.href} className="block text-xs font-medium text-primary hover:underline">{s.cta}</Link>}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
