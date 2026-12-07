'use client';

import { KeyRound, LogIn, MoreHorizontal, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/overlays';
import { Badge, Card } from '@/components/ui/primitives';
import { timeAgo } from '@/lib/utils';
import { OAUTH_FOR, oauthAction, PLATFORM_INFO, scopeLabel, STATUS_INFO, tokenHealth, type Connection, type Platform } from './platforms';

interface Props {
  platform: Platform;
  connections: Connection[];
  canManage: boolean;
  onConnect: () => void;
  onRotate: (c: Connection) => void;
  onCheck: (c: Connection) => void;
  onDisconnect: (c: Connection) => void;
  /** Whether this server has the platform's sign-in provider configured. Ignored for password-only platforms. */
  oauthConfigured?: boolean;
  /** Starts provider sign-in: no argument adds an account, a connection re-authorises it. */
  onSignIn?: (c?: Connection) => void;
  /** Disables sign-in buttons while the redirect URL is being fetched. */
  signingIn?: boolean;
}

export function PlatformCard({ platform, connections, canManage, onConnect, onRotate, onCheck, onDisconnect, oauthConfigured = false, onSignIn, signingIn }: Props) {
  const info = PLATFORM_INFO[platform];
  const oauth = OAUTH_FOR[platform];
  const status = connections[0]?.status ?? 'NOT_CONNECTED';
  const hintId = `oauth-hint-${platform}`;
  const noteId = `oauth-note-${platform}`;
  return (
    <Card className="flex min-w-0 flex-col p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-semibold text-primary dark:bg-primary/20">
          {info.mono}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[15px] font-semibold">{info.name}</h3>
            <Badge tone={STATUS_INFO[status].tone}>{STATUS_INFO[status].label}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{info.blurb}</p>
        </div>
      </div>

      {connections.length > 0 && (
        <ul className="mt-4 divide-y rounded-md border">
          {connections.map((c) => {
            const isOAuth = c.authType === 'OAUTH';
            const health = isOAuth ? tokenHealth(c) : null;
            return (
              <li key={c.id} className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {c.username ?? 'No username'} · {isOAuth ? `Signed in with ${oauth?.name ?? 'provider'}` : c.hasSecret ? 'password saved' : 'no password'}
                      {c.lastCheckedAt && <> · checked {timeAgo(c.lastCheckedAt)}</>}
                    </p>
                  </div>
                  {connections.length > 1 && <Badge tone={STATUS_INFO[c.status].tone} className="hidden sm:inline-flex">{STATUS_INFO[c.status].label}</Badge>}
                  {canManage && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${c.label}`}><MoreHorizontal /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onCheck(c)}><RefreshCw /> {isOAuth || platform === 'EMAIL' ? 'Check sign-in' : 'Check format'}</DropdownMenuItem>
                        {isOAuth && onSignIn && (
                          <DropdownMenuItem disabled={!oauthConfigured || signingIn} onSelect={() => onSignIn(c)}><LogIn /> Reconnect</DropdownMenuItem>
                        )}
                        {!isOAuth && !info.oauthOnly && <DropdownMenuItem onSelect={() => onRotate(c)}><KeyRound /> Replace password</DropdownMenuItem>}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive focus:text-destructive [&_svg]:!text-destructive" onSelect={() => onDisconnect(c)}>
                          <Trash2 /> Disconnect
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                {isOAuth && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone={health!.tone}><ShieldCheck className="size-3" /> {health!.label}</Badge>
                    {(c.scopes ?? []).filter((s) => s !== 'openid').map((s) => (
                      <Badge key={s} tone="outline" className="max-w-full truncate" title={s}>{scopeLabel(s)}</Badge>
                    ))}
                    {c.status === 'NEEDS_ATTENTION' && canManage && onSignIn && oauthConfigured && (
                      <Button variant="link" size="sm" className="h-auto px-0 text-xs" disabled={signingIn} onClick={() => onSignIn(c)}>Reconnect</Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <div className="mt-auto space-y-2 pt-4">
          {oauth && onSignIn && (
            <>
              <Button
                variant={connections.length ? 'outline' : 'default'} size="sm" className="w-full"
                disabled={!oauthConfigured || signingIn} aria-describedby={oauthConfigured ? (oauth.note ? noteId : undefined) : hintId} onClick={() => onSignIn()}
              >
                <LogIn /> {oauthAction(oauth)}
              </Button>
              {!oauthConfigured && <p id={hintId} className="text-center text-xs text-muted-foreground">Not configured on this server</p>}
              {oauth.note && <p id={noteId} className="text-xs text-muted-foreground">{oauth.note}</p>}
            </>
          )}
          {(!info.oauthOnly || !onSignIn) && (
            <Button variant={connections.length || (oauth && onSignIn) ? 'ghost' : 'outline'} size="sm" className="w-full" onClick={onConnect}>
              <Plus /> {oauth && onSignIn ? 'Save a password instead' : connections.length ? 'Add another account' : `Connect ${info.name}`}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
