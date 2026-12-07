'use client';

import { Loader2, MailCheck, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const { me, refresh } = useSession();
  const router = useRouter();
  const [state, setState] = React.useState<{ busy: boolean; error?: string }>({ busy: false });

  async function accept() {
    setState({ busy: true });
    try {
      const r = await api<{ workspaceId: string }>('/workspaces/invitations/accept', { method: 'POST', body: { token } });
      await refresh();
      router.replace(`/w/${r.workspaceId}`);
    } catch (e) {
      setState({ busy: false, error: e instanceof ApiError ? e.message : 'Could not accept the invitation' });
    }
  }

  return (
    <Card className="mx-auto mt-10 max-w-md">
      <CardContent className="space-y-4 p-8 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          {state.error ? <TriangleAlert className="size-5" /> : <MailCheck className="size-5" />}
        </span>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">You’ve been invited to a workspace</h1>
          <p className="text-sm text-muted-foreground">
            Joining as <span className="font-medium text-foreground">{me?.user.email ?? '…'}</span>. The invitation must match this email.
          </p>
        </div>
        {state.error && <p role="alert" className="rounded-md bg-destructive/5 px-3 py-2 text-sm text-destructive">{state.error}</p>}
        <div className="flex justify-center gap-2">
          <Button variant="outline" asChild><Link href="/dashboard">Not now</Link></Button>
          <Button onClick={accept} disabled={state.busy || !me}>
            {state.busy && <Loader2 className="animate-spin" />} Accept invitation
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
