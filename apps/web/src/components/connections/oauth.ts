'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { OAUTH_FOR, OAUTH_HOSTS, oauthErrorMessage, oauthNoteMessage, type OAuthProvider } from './platforms';

const NAMES: Record<OAuthProvider, string> = { google: 'Google', linkedin: 'LinkedIn', x: 'X', facebook: 'Facebook' };

/**
 * After the provider redirects back (?connected=google or ?oauth_error=code), toast once and strip the
 * params so a reload or a shared link doesn't repeat it.
 */
export function useOAuthReturn(onConnected: () => void) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const connected = params.get('connected');
  const error = params.get('oauth_error');
  const note = params.get('oauth_note');
  React.useEffect(() => {
    if (!connected && !error) return;
    if (connected) {
      toast.success(connected === 'facebook' ? 'Facebook Page connected' : connected in NAMES ? `Signed in with ${NAMES[connected as OAuthProvider]}` : 'Account connected');
      const n = oauthNoteMessage(note);
      if (n) toast.warning(n);
      onConnected();
    } else if (error) {
      toast.error(oauthErrorMessage(error));
    }
    const rest = new URLSearchParams(params.toString());
    rest.delete('connected');
    rest.delete('oauth_error');
    rest.delete('oauth_note');
    router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
  }, [connected, error]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Asks the API for the provider URL, then leaves the app. Resolves false on failure (already toasted). */
export async function startOAuth(workspaceId: string, provider: OAuthProvider, connectionId?: string, go: (url: string) => void = (u) => window.location.assign(u)) {
  try {
    const { url } = await api<{ url: string }>(`/workspaces/${workspaceId}/oauth/${provider}/start`, { method: 'POST', body: connectionId ? { connectionId } : {} });
    // Defence in depth: only ever navigate to the known provider hosts, over https.
    const u = new URL(url);
    if (u.protocol !== 'https:' || !OAUTH_HOSTS.includes(u.host)) throw new Error('Unexpected sign-in URL');
    go(url);
    return true;
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : 'Couldn’t start sign-in');
    return false;
  }
}

export const providerFor = (platform: string) => OAUTH_FOR[platform as keyof typeof OAUTH_FOR]?.provider ?? null;
