import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startOAuth, useOAuthReturn } from '@/components/connections/oauth';
import { PlatformCard } from '@/components/connections/platform-card';
import { oauthErrorMessage, scopeLabel, tokenHealth, type Connection } from '@/components/connections/platforms';

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => '/w/w1/connections',
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const gmail: Connection = {
  id: 'c1', platform: 'GMAIL', label: 'Gmail', username: 'r***@gmail.com', hasSecret: false, status: 'CONNECTED',
  lastCheckedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  authType: 'OAUTH', scopes: ['openid', 'https://www.googleapis.com/auth/gmail.readonly'], tokenExpiresAt: '2099-01-01T00:00:00Z', oauthConfigured: true,
};
const noop = () => undefined;
const card = (p: Partial<React.ComponentProps<typeof PlatformCard>>) => (
  <PlatformCard platform="GMAIL" connections={[]} canManage onConnect={noop} onRotate={noop} onCheck={noop} onDisconnect={noop} onSignIn={noop} {...p} />
);

beforeEach(() => { vi.clearAllMocks(); nav.params = new URLSearchParams(); });

describe('PlatformCard sign-in', () => {
  it('offers Sign in with Google when configured', () => {
    const onSignIn = vi.fn();
    render(card({ oauthConfigured: true, onSignIn }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(onSignIn).toHaveBeenCalledWith();
    expect(screen.queryByText('Not configured on this server')).toBeNull();
  });

  it('disables the button with a hint when the provider is off', () => {
    render(card({ platform: 'LINKEDIN', oauthConfigured: false }));
    const btn = screen.getByRole('button', { name: 'Sign in with LinkedIn' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleDescription('Not configured on this server');
    // LinkedIn keeps the manual password flow next to sign-in.
    expect(screen.getByRole('button', { name: /Save a password instead/ })).toBeEnabled();
  });

  it('shows scopes, provider and token health on OAuth rows, never a password line', () => {
    render(card({ connections: [gmail], oauthConfigured: true }));
    expect(screen.getByText(/Signed in with Google/)).toBeInTheDocument();
    expect(screen.getByText('Read Gmail')).toBeInTheDocument();
    expect(screen.queryByText('Identity')).toBeNull();
    expect(screen.getByText('Token active')).toBeInTheDocument();
    expect(screen.queryByText(/password/)).toBeNull();
  });

  it('offers Reconnect when the sign-in needs attention', () => {
    const onSignIn = vi.fn();
    render(card({ connections: [{ ...gmail, status: 'NEEDS_ATTENTION' }], oauthConfigured: true, onSignIn }));
    expect(screen.getByText('Sign-in expired')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onSignIn).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
  });

  it('offers Sign in with X with the pay-per-use caveat, disabled when not configured', () => {
    const { unmount } = render(card({ platform: 'X', oauthConfigured: true }));
    const btn = screen.getByRole('button', { name: 'Sign in with X' });
    expect(btn).toBeEnabled();
    expect(btn).toHaveAccessibleDescription(/bills this server’s X developer account per post/);
    unmount();
    render(card({ platform: 'X', oauthConfigured: false }));
    expect(screen.getByRole('button', { name: 'Sign in with X' })).toHaveAccessibleDescription('Not configured on this server');
    expect(screen.getByRole('button', { name: 'Sign in with X' })).toBeDisabled();
  });

  it('offers Connect Facebook Page and says personal profiles can’t be posted to', () => {
    const onSignIn = vi.fn();
    render(card({ platform: 'FACEBOOK', oauthConfigured: true, onSignIn }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect Facebook Page' }));
    expect(onSignIn).toHaveBeenCalledWith();
    expect(screen.getByText(/not to your personal profile/)).toBeInTheDocument();
  });

  it('hides sign-in from non-managers', () => {
    render(card({ canManage: false, oauthConfigured: true }));
    expect(screen.queryByRole('button', { name: /Sign in with/ })).toBeNull();
  });
});

describe('helpers', () => {
  it('labels scopes and token health', () => {
    expect(scopeLabel('w_member_social')).toBe('Post as you');
    expect(scopeLabel('tweet.write')).toBe('Post as you');
    expect(scopeLabel('pages_manage_posts')).toBe('Post to Page');
    expect(scopeLabel('https://example.com/auth/custom')).toBe('custom');
    expect(tokenHealth({ ...gmail, tokenExpiresAt: '2000-01-01T00:00:00Z' }).label).toBe('Refreshes on next use');
    expect(tokenHealth({ ...gmail, status: 'DISABLED' }).label).toBe('Paused');
  });
  it('maps unknown error codes to a generic message', () => {
    expect(oauthErrorMessage('denied')).toMatch(/cancelled/);
    expect(oauthErrorMessage('<script>')).toBe('Sign-in failed. Try again.');
    expect(oauthErrorMessage('no_pages')).toMatch(/not personal profiles/);
  });
});

function Return({ onConnected }: { onConnected: () => void }) { useOAuthReturn(onConnected); return null; }

describe('useOAuthReturn', () => {
  it('toasts success, refreshes and cleans the URL', () => {
    nav.params = new URLSearchParams('connected=google&tab=x');
    const onConnected = vi.fn();
    render(<Return onConnected={onConnected} />);
    expect(toast.success).toHaveBeenCalledWith('Signed in with Google');
    expect(onConnected).toHaveBeenCalled();
    expect(nav.replace).toHaveBeenCalledWith('/w/w1/connections?tab=x', { scroll: false });
  });
  it('toasts a Facebook Page connect with the plan-limit note, then strips it', () => {
    nav.params = new URLSearchParams('connected=facebook&oauth_note=pages_skipped');
    render(<Return onConnected={noop} />);
    expect(toast.success).toHaveBeenCalledWith('Facebook Page connected');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/connection limit/));
    expect(nav.replace).toHaveBeenCalledWith('/w/w1/connections', { scroll: false });
  });

  it('toasts a known error message and does nothing without params', () => {
    nav.params = new URLSearchParams('oauth_error=invalid_state');
    const { unmount } = render(<Return onConnected={noop} />);
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/expired/));
    expect(nav.replace).toHaveBeenCalledWith('/w/w1/connections', { scroll: false });
    unmount();
    vi.clearAllMocks();
    nav.params = new URLSearchParams();
    render(<Return onConnected={noop} />);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('startOAuth', () => {
  const respond = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })));

  it('posts to start and navigates to the provider', async () => {
    respond({ url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s' });
    const go = vi.fn();
    expect(await startOAuth('w1', 'google', 'c1', go)).toBe(true);
    const [path, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(path).toBe('/api/workspaces/w1/oauth/google/start');
    expect(JSON.parse(init.body)).toEqual({ connectionId: 'c1' });
    expect(go).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=s');
  });

  it('navigates to X and Facebook sign-in hosts', async () => {
    for (const url of ['https://x.com/i/oauth2/authorize?state=s', 'https://www.facebook.com/v27.0/dialog/oauth?state=s']) {
      respond({ url });
      const go = vi.fn();
      expect(await startOAuth('w1', url.includes('x.com') ? 'x' : 'facebook', undefined, go)).toBe(true);
      expect(go).toHaveBeenCalledWith(url);
    }
  });

  it('refuses to navigate anywhere but the provider', async () => {
    respond({ url: 'https://evil.example/phish' });
    const go = vi.fn();
    expect(await startOAuth('w1', 'google', undefined, go)).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it('toasts the API message on failure', async () => {
    respond({ message: 'Google sign-in is not configured on this server' }, 400);
    await waitFor(async () => expect(await startOAuth('w1', 'google', undefined, vi.fn())).toBe(false));
    expect(toast.error).toHaveBeenCalledWith('Google sign-in is not configured on this server');
  });
});
