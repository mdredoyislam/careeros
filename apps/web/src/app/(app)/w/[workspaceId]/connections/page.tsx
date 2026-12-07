'use client';

import { can, PLAN_LIMITS } from '@careeros/shared';
import { ArrowRight, Info, Radar, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { PageHeader } from '@/components/app-shell';
import { ConnectDialog, type ConnectMode } from '@/components/connections/connect-dialog';
import { providerFor, startOAuth, useOAuthReturn } from '@/components/connections/oauth';
import { PlatformCard } from '@/components/connections/platform-card';
import { OAUTH_FOR, PLATFORMS, type Connection, type OAuthProviders } from '@/components/connections/platforms';
import { Badge, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useWorkspace } from '@/lib/session';

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

export default function ConnectionsPage() {
  // useSearchParams (in useOAuthReturn) needs a Suspense boundary in the App Router.
  return <React.Suspense><Connections /></React.Suspense>;
}

function Connections() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const ws = useWorkspace(workspaceId);
  const { data, isLoading, mutate } = useSWR<Connection[]>(`/workspaces/${workspaceId}/connections`);
  const { data: providers } = useSWR<OAuthProviders>('/oauth/providers');
  const [mode, setMode] = React.useState<ConnectMode | null>(null);
  const [signingIn, setSigningIn] = React.useState(false);
  useOAuthReturn(() => mutate());
  const canManage = !!ws && can(ws.role, 'connections.manage');
  const limit = ws ? PLAN_LIMITS[ws.plan].connections : null;

  async function check(c: Connection) {
    try {
      const r = await api<Connection & { issues: string[] }>(`/workspaces/${workspaceId}/connections/${c.id}/check`, { method: 'POST' });
      if (r.issues.length) toast.warning(r.issues.join('. '));
      else toast.success(c.platform === 'EMAIL' ? 'Signed in to your mailbox' : 'Format looks right');
      mutate();
    } catch (e) { fail(e); }
  }

  async function signIn(platform: Connection['platform'], c?: Connection) {
    const p = providerFor(platform);
    if (!p) return;
    setSigningIn(true);
    // On success the browser leaves the page, so only reset on failure.
    if (!(await startOAuth(workspaceId, p, c?.id))) setSigningIn(false);
  }

  async function disconnect(c: Connection) {
    const what = c.authType === 'OAUTH' ? 'Access is revoked at the provider and the tokens are deleted.' : 'The saved password is deleted permanently.';
    if (!confirm(`Disconnect ${c.label}? ${what}`)) return;
    try {
      await api(`/workspaces/${workspaceId}/connections/${c.id}`, { method: 'DELETE' });
      toast.success(`${c.label} disconnected`);
      mutate();
    } catch (e) { fail(e); }
  }

  return (
    <>
      <PageHeader
        title="Profiles"
        description="Accounts the career agent will work through."
        actions={data && limit !== null && <Badge tone={data.length >= limit ? 'warning' : 'outline'} className="tabular">{data.length} / {limit} used</Badge>}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <div className="flex gap-3 rounded-xl border bg-card p-4 text-sm">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" />
          <p><span className="font-medium">Encrypted with AES-256-GCM.</span> <span className="text-muted-foreground">CareerOS never posts or applies without your approval.</span></p>
        </div>
        <div className="flex gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-5 shrink-0" />
          <p>Gmail, LinkedIn, X and Facebook Pages use secure sign-in with the provider; no password is stored. Email “Check” signs in to your mailbox; for other sites it validates the format only.</p>
        </div>
      </div>

      <div className="mb-6 flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm sm:flex-row sm:items-center">
        <Radar className="size-5 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1">
          <span className="font-medium">Finding jobs needs no login.</span>{' '}
          <span className="text-muted-foreground">bdjobs, LinkedIn, Facebook and X jobs come from a saved search on Discover. Connect <span className="font-medium text-foreground">Email</span> so the agent can read job-alert emails and send approved applications from your address.</span>
        </p>
        <Link href={`/w/${workspaceId}/discover`} className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline">Set up job search <ArrowRight className="size-3.5" /></Link>
      </div>

      {ws && !canManage && <p className="mb-4 text-sm text-muted-foreground">Only owners and admins can connect or change profiles.</p>}
      {ws && limit !== null && data && data.length >= limit && canManage && (
        <p className="mb-4 text-sm text-muted-foreground">
          You’ve used every connection on the Free plan. <Link href={`/w/${workspaceId}/billing`} className="font-medium text-primary hover:underline">Upgrade to Pro</Link> for unlimited.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {isLoading || !data
          ? PLATFORMS.map((p) => <Skeleton key={p} className="h-36 rounded-xl" />)
          : PLATFORMS.map((p) => (
            <PlatformCard
              key={p}
              platform={p}
              connections={data.filter((c) => c.platform === p)}
              canManage={canManage}
              onConnect={() => setMode({ kind: 'create', platform: p })}
              onRotate={(c) => setMode({ kind: 'rotate', connection: c })}
              onCheck={check}
              onDisconnect={disconnect}
              oauthConfigured={!!(OAUTH_FOR[p] && providers?.[OAUTH_FOR[p]!.provider])}
              onSignIn={OAUTH_FOR[p] ? (c) => signIn(p, c) : undefined}
              signingIn={signingIn}
            />
          ))}
      </div>

      <ConnectDialog mode={mode} workspaceId={workspaceId} onOpenChange={(o) => !o && setMode(null)} onDone={() => mutate()} />
    </>
  );
}
