'use client';

import type { AuditRow } from '@careeros/shared';
import { can } from '@careeros/shared';
import { ArrowRight, BriefcaseBusiness, CheckCircle2, Circle, FileText, PenSquare, Sparkles, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { ActivityList } from '@/components/activity-list';
import { PageHeader } from '@/components/app-shell';
import { StatCard } from '@/components/stat-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { useSession, useWorkspace } from '@/lib/session';

interface Overview { members: number; pendingInvites: number; events7d: number; recent: AuditRow[] }

const MODULES = [
  { icon: FileText, title: 'CV builder', body: 'ATS-scored CVs with professional templates, tailored per job.', path: 'cv' },
  { icon: BriefcaseBusiness, title: 'Job applications', body: 'Import roles and prepare tailored applications for your approval.', path: 'jobs' },
  { icon: PenSquare, title: 'Content studio', body: 'Draft and schedule posts for LinkedIn, X and Facebook.', path: 'content' },
];

export default function WorkspaceOverview() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const { me } = useSession();
  const { data, isLoading } = useSWR<Overview>(`/workspaces/${workspaceId}/overview`);
  const firstName = me?.user.name.split(' ')[0];

  const steps = [
    { done: true, label: 'Create your account and workspace' },
    { done: (data?.members ?? 0) > 1 || (data?.pendingInvites ?? 0) > 0, label: 'Invite a teammate or mentor to review', href: `/w/${workspaceId}/members` },
    { done: false, label: 'Create your master CV', href: `/w/${workspaceId}/cv` },
    { done: false, label: 'Add your LinkedIn, bdjobs and Glassdoor profiles', href: `/w/${workspaceId}/connections` },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHeader
        title={firstName ? `Good to see you, ${firstName}` : 'Overview'}
        description={ws ? <>Here’s what’s happening in <span className="font-medium text-foreground">{ws.name}</span>.</> : undefined}
        actions={ws && can(ws.role, 'members.invite') && (
          <Button asChild><Link href={`/w/${workspaceId}/members?invite=1`}><UserPlus /> Invite member</Link></Button>
        )}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Members" value={data?.members} loading={isLoading} icon={Users} hint="People with access" />
        <StatCard label="Pending invites" value={data?.pendingInvites} loading={isLoading} icon={UserPlus} hint="Awaiting acceptance" />
        <StatCard label="Events (7 days)" value={data?.events7d} loading={isLoading} icon={Sparkles} hint="Actions in this workspace" />
        <StatCard label="Plan" value={ws ? (ws.plan === 'PRO' ? 'Pro' : 'Free') : undefined} loading={!ws} icon={CheckCircle2} hint={ws ? `You are ${ws.role.toLowerCase()}` : ''} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between">
            <div className="space-y-1">
              <CardTitle>Get set up</CardTitle>
              <CardDescription>{doneCount} of {steps.length} done</CardDescription>
            </div>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={doneCount} aria-valuemin={0} aria-valuemax={steps.length} aria-label="Setup progress">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
            </div>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {steps.map((s) => (
                <li key={s.label} className="flex items-center gap-3 py-3">
                  {s.done ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5 text-muted-foreground/50" />}
                  <span className={s.done ? 'text-sm text-muted-foreground line-through decoration-muted-foreground/40' : 'text-sm'}>{s.label}</span>
                  {!s.done && s.href && (
                    <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href={s.href}>Start <ArrowRight /></Link></Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card className="min-w-0 lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent activity</CardTitle>
            {ws && can(ws.role, 'audit.read') && (
              <Button asChild variant="link" size="sm" className="h-auto p-0"><Link href={`/w/${workspaceId}/activity`}>View all</Link></Button>
            )}
          </CardHeader>
          <CardContent className="pt-3">
            <ActivityList items={data?.recent} loading={isLoading} />
          </CardContent>
        </Card>
      </div>

      <h2 className="mt-10 mb-3 text-sm font-medium text-muted-foreground">Career agent</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {MODULES.map(({ icon: Icon, title, body, path }) => (
          <Link key={title} href={`/w/${workspaceId}/${path}`} className="rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none">
          <Card className="group relative h-full overflow-hidden transition hover:border-primary/40">
            <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
                <ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
              </div>
              <div>
                <p className="font-medium">{title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              </div>
            </CardContent>
          </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
