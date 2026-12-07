import type { PlanLimits } from '@careeros/shared';

export const PLATFORMS = ['EMAIL', 'LINKEDIN', 'BDJOBS', 'GLASSDOOR', 'FIVERR', 'UPWORK', 'GMAIL', 'X', 'FACEBOOK'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type ConnectionStatus = 'NOT_CONNECTED' | 'CONNECTED' | 'NEEDS_ATTENTION' | 'DISABLED';

export interface Connection {
  id: string;
  platform: Platform;
  label: string;
  username: string | null;
  hasSecret: boolean;
  status: ConnectionStatus;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Older API responses lack these; treat missing as a password row. */
  authType?: 'PASSWORD' | 'OAUTH';
  scopes?: string[];
  tokenExpiresAt?: string | null;
  /** The server can start sign-in for this row's platform. */
  oauthConfigured?: boolean;
}

export type OAuthProvider = 'google' | 'linkedin' | 'x' | 'facebook';
/** Older API responses only report google and linkedin; a missing key means not configured. */
export type OAuthProviders = Partial<Record<OAuthProvider, boolean>>;

export interface OAuthInfo {
  provider: OAuthProvider;
  name: string;
  /** Button text; defaults to "Sign in with {name}". */
  action?: string;
  /** Shown under the button: what this sign-in can and can't do. */
  note?: string;
}

/** Platforms that sign in with their provider instead of a saved password. */
export const OAUTH_FOR: Partial<Record<Platform, OAuthInfo>> = {
  GMAIL: { provider: 'google', name: 'Google' },
  LINKEDIN: { provider: 'linkedin', name: 'LinkedIn' },
  X: {
    provider: 'x', name: 'X',
    note: 'Posting goes through the X API, which bills this server’s X developer account per post (pay-per-use credits).',
  },
  FACEBOOK: {
    provider: 'facebook', name: 'Facebook', action: 'Connect Facebook Page',
    note: 'Facebook only allows apps to post to Pages you manage, not to your personal profile. Each Page becomes its own connection.',
  },
};
export const oauthAction = (o: OAuthInfo) => o.action ?? `Sign in with ${o.name}`;
/** Hosts startOAuth may navigate to. */
export const OAUTH_HOSTS = ['accounts.google.com', 'www.linkedin.com', 'x.com', 'www.facebook.com'];

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Identity',
  email: 'Email address',
  profile: 'Name',
  'https://www.googleapis.com/auth/userinfo.email': 'Email address',
  'https://www.googleapis.com/auth/userinfo.profile': 'Name',
  'https://www.googleapis.com/auth/gmail.readonly': 'Read Gmail',
  w_member_social: 'Post as you',
  'tweet.read': 'Read posts',
  'tweet.write': 'Post as you',
  'users.read': 'Profile',
  'offline.access': 'Stay signed in',
  pages_show_list: 'List Pages',
  pages_manage_posts: 'Post to Page',
  pages_read_engagement: 'Read Page',
};
/** Human label for a granted scope; unknown scopes show their last path segment. */
export const scopeLabel = (s: string) => SCOPE_LABELS[s] ?? s.split('/').pop() ?? s;

export type TokenHealth = { label: string; tone: 'success' | 'warning' | 'outline' | 'default' };
/**
 * The access token refreshes itself, so a past expiry is normal; what matters is whether the grant still works,
 * which the API reports as status.
 */
export function tokenHealth(c: Connection, now = Date.now()): TokenHealth {
  if (c.status === 'DISABLED') return { label: 'Paused', tone: 'default' };
  if (c.status === 'NEEDS_ATTENTION') return { label: 'Sign-in expired', tone: 'warning' };
  if (c.status !== 'CONNECTED') return { label: 'Not signed in', tone: 'outline' };
  if (!c.tokenExpiresAt) return { label: 'Token active', tone: 'success' };
  return new Date(c.tokenExpiresAt).getTime() > now ? { label: 'Token active', tone: 'success' } : { label: 'Refreshes on next use', tone: 'success' };
}

/** ?oauth_error codes the API redirects with. Anything else gets the generic message. */
const OAUTH_ERRORS: Record<string, string> = {
  denied: 'Sign-in was cancelled.',
  invalid_state: 'That sign-in link expired or was already used. Try again.',
  session: 'Sign in to CareerOS as the same user who started, then try again.',
  forbidden: 'Your role can no longer manage profiles in this workspace.',
  plan_limit: 'You’ve reached your plan’s connection limit.',
  duplicate: 'That account is already connected.',
  not_found: 'That connection was removed while you were signing in.',
  exchange_failed: 'The provider didn’t accept the sign-in. Try again.',
  identity_failed: 'Couldn’t read your account details from the provider.',
  no_pages: 'No Facebook Pages found that you can post to. Facebook only lets apps post to Pages, not personal profiles.',
  page_missing: 'That Facebook Page wasn’t in the sign-in. Make sure you still manage it and select it when Facebook asks.',
};
export const oauthErrorMessage = (code: string) => OAUTH_ERRORS[code] ?? 'Sign-in failed. Try again.';

/** ?oauth_note codes on a successful sign-in that still needs a word. */
const OAUTH_NOTES: Record<string, string> = {
  pages_skipped: 'Some Facebook Pages weren’t added because your plan’s connection limit was reached.',
};
export const oauthNoteMessage = (code: string | null) => (code ? OAUTH_NOTES[code] ?? null : null);

export const PLATFORM_INFO: Record<Platform, { name: string; mono: string; blurb: string; userLabel: string; oauthOnly?: boolean; secretLabel?: string }> = {
  EMAIL: { name: 'Email', mono: '@', blurb: 'Reads job alerts, sends approved applications', userLabel: 'Email address', secretLabel: 'App password' },
  LINKEDIN: { name: 'LinkedIn', mono: 'in', blurb: 'Jobs, Easy Apply and posts', userLabel: 'Email or profile handle' },
  BDJOBS: { name: 'Bdjobs', mono: 'bd', blurb: 'Optional: jobs are found without a login', userLabel: 'Username or email' },
  GLASSDOOR: { name: 'Glassdoor', mono: 'gd', blurb: 'Jobs and company reviews', userLabel: 'Email' },
  FIVERR: { name: 'Fiverr', mono: 'fi', blurb: 'Freelance gigs and orders', userLabel: 'Username or email' },
  UPWORK: { name: 'Upwork', mono: 'up', blurb: 'Freelance proposals', userLabel: 'Username or email' },
  GMAIL: { name: 'Gmail', mono: 'gm', blurb: 'Recruiter replies and follow-ups', userLabel: 'Gmail address', oauthOnly: true },
  X: { name: 'X', mono: 'x', blurb: 'Posts', userLabel: 'Handle or email' },
  FACEBOOK: { name: 'Facebook', mono: 'fb', blurb: 'Page posts', userLabel: 'Email or username' },
};

export const STATUS_INFO: Record<ConnectionStatus, { label: string; tone: 'success' | 'warning' | 'outline' | 'default' }> = {
  CONNECTED: { label: 'Connected', tone: 'success' },
  NEEDS_ATTENTION: { label: 'Needs attention', tone: 'warning' },
  NOT_CONNECTED: { label: 'Not connected', tone: 'outline' },
  DISABLED: { label: 'Disabled', tone: 'default' },
};

export type UsageKey = 'members' | 'cvs' | 'applicationsPerMonth' | 'postsPerMonth' | 'connections';
export interface Usage { plan: 'FREE' | 'PRO'; limits: PlanLimits; usage: Record<UsageKey, number | null> }

export const USAGE_LABELS: Record<UsageKey, string> = {
  members: 'Members',
  cvs: 'CVs',
  applicationsPerMonth: 'Applications this month',
  postsPerMonth: 'Posts this month',
  connections: 'Connected profiles',
};

/** Fraction of the limit used, clamped to 0..1. null when unlimited or the count is unavailable. */
export function usedFraction(used: number | null, limit: number | null): number | null {
  if (used === null || limit === null || limit <= 0) return null;
  return Math.min(1, Math.max(0, used / limit));
}

export const fmtLimit = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString('en-US'));

/** Where to make an app password for a mailbox, by address. Mirrors the API's supported providers. */
export function appPasswordHelp(address: string): { provider: string; url: string } | null {
  const d = address.split('@')[1]?.toLowerCase() ?? '';
  if (/^(gmail|googlemail)\.com$/.test(d)) return { provider: 'Google', url: 'https://myaccount.google.com/apppasswords' };
  if (/^(outlook|hotmail|live|msn)\./.test(d)) return { provider: 'Microsoft', url: 'https://account.live.com/proofs/AppPassword' };
  if (/^(yahoo|ymail)\./.test(d)) return { provider: 'Yahoo', url: 'https://login.yahoo.com/account/security' };
  if (/^(icloud|me|mac)\.com$/.test(d)) return { provider: 'Apple', url: 'https://appleid.apple.com' };
  if (/^zoho\./.test(d)) return { provider: 'Zoho', url: 'https://accounts.zoho.com' };
  return null;
}
