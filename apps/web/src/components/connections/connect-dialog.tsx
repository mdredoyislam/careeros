'use client';

import { Info, KeyRound, Lock } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { appPasswordHelp, PLATFORM_INFO, type Connection, type Platform } from './platforms';

export type ConnectMode = { kind: 'create'; platform: Platform } | { kind: 'rotate'; connection: Connection };

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

/**
 * Create a connection or replace its secret. The secret field is type=password, never prefilled,
 * and cleared from the form as soon as the request is sent; the API never returns it.
 */
export function ConnectDialog({ mode, workspaceId, onOpenChange, onDone }: { mode: ConnectMode | null; workspaceId: string; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [address, setAddress] = React.useState('');
  const platform = mode ? (mode.kind === 'create' ? mode.platform : mode.connection.platform) : 'LINKEDIN';
  const info = PLATFORM_INFO[platform];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const secret = (f.get('secret') as string | null) || undefined;
    const secretInput = form.elements.namedItem('secret') as HTMLInputElement | null;
    if (secretInput) secretInput.value = '';
    setBusy(true);
    try {
      // A mailbox is logged into once on save; its issues come back with the row.
      let saved: { status?: string; issues?: string[] };
      if (mode.kind === 'create') {
        saved = await api(`/workspaces/${workspaceId}/connections`, {
          method: 'POST',
          body: { platform, label: f.get('label'), username: (f.get('username') as string) || undefined, ...(secret ? { secret } : {}) },
        });
      } else {
        saved = await api(`/workspaces/${workspaceId}/connections/${mode.connection.id}/secret`, { method: 'POST', body: { secret } });
      }
      if (saved.issues?.length) toast.warning(`${info.name} saved, but the login failed`, { description: saved.issues[0] });
      else if (platform === 'EMAIL') toast.success('Email connected. Job alerts can be read and approved applications sent.');
      else toast.success(mode.kind === 'create' ? `${info.name} saved` : 'Password replaced');
      onDone();
      onOpenChange(false);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const title = mode?.kind === 'rotate' ? `Replace ${info.name} password` : `Connect ${info.name}`;
  const description = mode?.kind === 'rotate'
    ? 'The old password is overwritten. It can’t be viewed, only replaced.'
    : info.oauthOnly ? 'Saves the address only. Use “Sign in with Google” to actually connect Gmail.' : 'Saved encrypted. Nothing is posted or applied without your approval.';

  return (
    <Dialog open={!!mode} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <form onSubmit={submit} className="space-y-4" autoComplete="off">
          {mode?.kind === 'create' && (
            <>
              <div className="space-y-2">
                <Label htmlFor="conn-label">Label</Label>
                <Input id="conn-label" name="label" required maxLength={60} defaultValue={info.name} placeholder={`e.g. Personal ${info.name}`} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="conn-username">{info.userLabel}</Label>
                <Input
                  id="conn-username" name="username" maxLength={254} required={info.oauthOnly || platform === 'EMAIL'} type={info.oauthOnly || platform === 'EMAIL' ? 'email' : 'text'}
                  autoComplete="off" spellCheck={false} onChange={(e) => setAddress(e.target.value)} placeholder={platform === 'EMAIL' ? 'you@gmail.com' : undefined}
                />
              </div>
            </>
          )}
          {info.oauthOnly ? (
            <p className="flex gap-2 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" /> Gmail never takes a password here. Only Sign in with Google (OAuth) connects it; a saved address stays “Not connected”.
            </p>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="conn-secret">{info.secretLabel ?? 'Password'}</Label>
              <Input
                id="conn-secret" name="secret" type="password" required={mode?.kind === 'rotate' || platform === 'EMAIL'} maxLength={512}
                defaultValue="" autoComplete="new-password" placeholder={mode?.kind === 'rotate' ? `New ${(info.secretLabel ?? 'password').toLowerCase()}` : platform === 'EMAIL' ? '16-character app password' : 'Optional for now'}
              />
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3" /> Write-only. You won’t be able to see it again.</p>
              {platform === 'EMAIL' && <MailboxHelp address={address} />}
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}><KeyRound /> {mode?.kind === 'rotate' ? 'Replace password' : 'Save connection'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** App passwords, not account passwords: providers refuse the normal password over IMAP, and an app password can be revoked alone. */
function MailboxHelp({ address }: { address: string }) {
  const help = appPasswordHelp(address);
  return (
    <div className="space-y-1 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
      <p className="flex gap-2"><Info className="mt-0.5 size-3.5 shrink-0" /> Use an <span className="font-medium text-foreground">app password</span>, not your normal password. You can revoke it any time without changing your password.</p>
      {help
        ? <p className="pl-5.5">Make one at <a href={help.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">{help.provider} app passwords</a> (2-step verification must be on).</p>
        : address.includes('@') && <p className="pl-5.5 text-warning">Gmail, Outlook, Yahoo, iCloud and Zoho addresses are supported.</p>}
      <p className="pl-5.5">CareerOS reads only job-alert emails (LinkedIn, bdjobs, Indeed, Glassdoor, Upwork) and sends an application only after you approve it.</p>
    </div>
  );
}
