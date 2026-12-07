// Pure OAuth provider config and helpers (no I/O) so they are unit-tested directly.
import { createHash, randomBytes } from 'node:crypto';
import type { Env } from '../config/env';

export const PROVIDERS = ['google', 'linkedin', 'x', 'facebook'] as const;
export type ProviderSlug = (typeof PROVIDERS)[number];
export const isProvider = (p: unknown): p is ProviderSlug => typeof p === 'string' && (PROVIDERS as readonly string[]).includes(p);

/** Graph API version for Facebook Login and Pages calls (v27.0 released 2026-11-04). */
export const FB_GRAPH = 'v27.0';
export const FB_GRAPH_URL = `https://graph.facebook.com/${FB_GRAPH}`;

export type ProviderEnum = 'GOOGLE' | 'LINKEDIN' | 'X' | 'FACEBOOK';
export type ProviderPlatform = 'GMAIL' | 'LINKEDIN' | 'X' | 'FACEBOOK';

export interface ProviderDef {
  enumName: ProviderEnum;
  platform: ProviderPlatform;
  /** Provider name for messages ("Google sign-in is not configured"). */
  name: string;
  /** What the connected account is called ("That connection is not a Gmail account"). */
  accountLabel: string;
  authUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  /** null = the provider has no revoke call we can make with what we store. */
  revokeUrl: string | null;
  scopes: string[];
  scopeSeparator: ' ' | ',';
  /** Scope a connection is useless without; missing it leaves the row NEEDS_ATTENTION. */
  requiredScope: string;
  /** How the token endpoint authenticates the client: form fields, or HTTP Basic (X confidential clients). */
  clientAuth: 'body' | 'basic';
  /** Facebook's web login flow documents no PKCE; it relies on state plus the server-side app secret. */
  pkce: boolean;
  /** Refresh errors that mean the grant is gone (only a fresh sign-in helps). */
  revokedErrors: string[];
  extraAuthParams: Record<string, string>;
  env: { id: keyof Env; secret: keyof Env };
}

export const PROVIDER: Record<ProviderSlug, ProviderDef> = {
  google: {
    enumName: 'GOOGLE', platform: 'GMAIL', name: 'Google', accountLabel: 'Gmail',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userinfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    revokeUrl: 'https://oauth2.googleapis.com/revoke',
    scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'], scopeSeparator: ' ',
    requiredScope: 'https://www.googleapis.com/auth/gmail.readonly',
    clientAuth: 'body', pkce: true, revokedErrors: ['invalid_grant'],
    // offline + consent so Google issues a refresh token every time, not only on first consent.
    extraAuthParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
    env: { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET' },
  },
  linkedin: {
    enumName: 'LINKEDIN', platform: 'LINKEDIN', name: 'LinkedIn', accountLabel: 'LinkedIn',
    authUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    userinfoUrl: 'https://api.linkedin.com/v2/userinfo',
    revokeUrl: 'https://www.linkedin.com/oauth/v2/revoke',
    scopes: ['openid', 'profile', 'email', 'w_member_social'], scopeSeparator: ' ', requiredScope: 'w_member_social',
    clientAuth: 'body', pkce: true, revokedErrors: ['invalid_grant'],
    extraAuthParams: {},
    env: { id: 'LINKEDIN_CLIENT_ID', secret: 'LINKEDIN_CLIENT_SECRET' },
  },
  // https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
  x: {
    enumName: 'X', platform: 'X', name: 'X', accountLabel: 'X',
    authUrl: 'https://x.com/i/oauth2/authorize',
    tokenUrl: 'https://api.x.com/2/oauth2/token',
    userinfoUrl: 'https://api.x.com/2/users/me',
    revokeUrl: 'https://api.x.com/2/oauth2/revoke',
    // offline.access is what makes X issue a refresh token (access tokens last about 2 hours).
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'], scopeSeparator: ' ', requiredScope: 'tweet.write',
    // X rotates refresh tokens and answers a spent one with invalid_request.
    clientAuth: 'basic', pkce: true, revokedErrors: ['invalid_grant', 'invalid_request'],
    extraAuthParams: {},
    env: { id: 'X_CLIENT_ID', secret: 'X_CLIENT_SECRET' },
  },
  // https://developers.facebook.com/documentation/facebook-login/guides/advanced/manual-flow
  facebook: {
    enumName: 'FACEBOOK', platform: 'FACEBOOK', name: 'Facebook', accountLabel: 'Facebook Page',
    authUrl: `https://www.facebook.com/${FB_GRAPH}/dialog/oauth`,
    tokenUrl: `${FB_GRAPH_URL}/oauth/access_token`,
    userinfoUrl: `${FB_GRAPH_URL}/me/accounts`,
    // Revoking needs the user token, which is never stored (only Page tokens are).
    revokeUrl: null,
    scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'], scopeSeparator: ',', requiredScope: 'pages_manage_posts',
    clientAuth: 'body', pkce: false, revokedErrors: [],
    extraAuthParams: {},
    env: { id: 'FACEBOOK_APP_ID', secret: 'FACEBOOK_APP_SECRET' },
  },
};

export const slugFor = (e: ProviderEnum): ProviderSlug => PROVIDERS.find((p) => PROVIDER[p].enumName === e)!;
export const slugForPlatform = (platform: string): ProviderSlug | null => PROVIDERS.find((p) => PROVIDER[p].platform === platform) ?? null;

export const randomToken = () => randomBytes(32).toString('base64url');
export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export const redirectUri = (appUrl: string, p: ProviderSlug) => `${appUrl}/api/oauth/${p}/callback`;

export function buildAuthUrl(p: ProviderSlug, clientId: string, appUrl: string, state: string, verifier: string): string {
  const d = PROVIDER[p];
  const q = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri(appUrl, p), scope: d.scopes.join(d.scopeSeparator), state,
    ...(d.pkce ? { code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256' } : {}), ...d.extraAuthParams,
  });
  return `${d.authUrl}?${q}`;
}

/** Google and X report scopes space-separated, LinkedIn and Facebook comma-separated. */
export const parseScopes = (s: unknown, fallback: string[]): string[] =>
  typeof s === 'string' && s.trim() ? [...new Set(s.split(/[\s,]+/).filter(Boolean))] : fallback;

/** Where the browser lands after the callback. Always under APP_URL; nothing from the request is used. */
export function landing(appUrl: string, workspaceId: string | null, q: { connected?: ProviderSlug; error?: string; note?: string }): string {
  const path = workspaceId ? `/w/${encodeURIComponent(workspaceId)}/connections` : '/dashboard';
  let qs = q.connected ? `connected=${q.connected}` : `oauth_error=${encodeURIComponent(q.error ?? 'failed')}`;
  if (q.connected && q.note) qs += `&oauth_note=${encodeURIComponent(q.note)}`;
  return `${appUrl}${path}?${qs}`;
}

/** Sealed OAuth payload: {a: access, r?: refresh}. */
export interface TokenPair { a: string; r?: string }

export interface TokenResponse { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string | Record<string, unknown> }
export const expiryFrom = (t: TokenResponse, now = Date.now()) =>
  typeof t.expires_in === 'number' && t.expires_in > 0 ? new Date(now + t.expires_in * 1000) : null;

/** A Page from GET /me/accounts. Pages without CREATE_CONTENT can't be posted to. */
export interface FbPage { id: string; name: string; access_token: string; tasks?: string[] }
export function usablePages(data: unknown): FbPage[] {
  if (!Array.isArray(data)) return [];
  return data.filter((p): p is FbPage =>
    !!p && typeof p.id === 'string' && /^\d{1,30}$/.test(p.id) && typeof p.name === 'string' && typeof p.access_token === 'string' && !!p.access_token
    && (!Array.isArray(p.tasks) || p.tasks.includes('CREATE_CONTENT')));
}

/** GET /me/permissions -> granted permission names. */
export const grantedPermissions = (data: unknown): string[] =>
  Array.isArray(data) ? data.filter((p) => p?.status === 'granted' && typeof p.permission === 'string').map((p) => p.permission as string) : [];
