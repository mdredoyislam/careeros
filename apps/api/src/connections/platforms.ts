// Pure helpers for platform connections (no I/O) so they are unit-tested directly.
import { HttpException, HttpStatus } from '@nestjs/common';
import { PLAN_LIMITS } from '@careeros/shared';
import { decryptSecret, encryptSecret } from '../common/crypto';

export const PLATFORMS = ['LINKEDIN', 'BDJOBS', 'GLASSDOOR', 'FIVERR', 'UPWORK', 'GMAIL', 'X', 'FACEBOOK', 'EMAIL'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type ConnectionStatus = 'NOT_CONNECTED' | 'CONNECTED' | 'NEEDS_ATTENTION' | 'DISABLED';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE: Record<Platform, RegExp> = {
  LINKEDIN: /^[a-z0-9-]{3,100}$/i,
  BDJOBS: /^[\w.-]{3,64}$/,
  GLASSDOOR: /^[\w.-]{3,64}$/,
  FIVERR: /^[a-z0-9_]{4,32}$/i,
  UPWORK: /^[\w.-]{3,64}$/,
  GMAIL: /^$/, // Gmail is an address, never a handle
  X: /^@?\w{1,15}$/,
  FACEBOOK: /^[a-z0-9.]{5,50}$/i,
  EMAIL: /^$/, // a mailbox is an address
};

/** Format-only check; nothing here talks to the platform. Returns human-readable problems. */
export function checkFormat(platform: Platform, username: string | null, hasSecret: boolean): string[] {
  const issues: string[] = [];
  const address = platform === 'GMAIL' || platform === 'EMAIL';
  if (!username) issues.push(platform === 'GMAIL' ? 'Add the Gmail address' : platform === 'EMAIL' ? 'Add the email address' : 'Add the username or email you sign in with');
  else if (!EMAIL.test(username) && !HANDLE[platform].test(username)) {
    issues.push(address ? 'Not a valid email address' : 'Username has an unexpected format');
  }
  if (platform !== 'GMAIL' && !hasSecret) issues.push(platform === 'EMAIL' ? 'No app password saved' : 'No password saved');
  return issues;
}

/** Status after a format check for a password row. A Gmail address saved by hand stays NOT_CONNECTED; only Google sign-in (OAuth) connects it. */
export function statusFor(platform: Platform, issues: string[], hasSecret: boolean): ConnectionStatus {
  if (platform === 'GMAIL') return 'NOT_CONNECTED';
  if (issues.length) return hasSecret ? 'NEEDS_ATTENTION' : 'NOT_CONNECTED';
  return 'CONNECTED';
}

/** r***@gmail.com · ra***n · r*** */
export function maskUsername(u: string | null): string | null {
  if (!u) return null;
  const at = u.indexOf('@');
  if (at > 0) return `${u[0]}***${u.slice(at)}`;
  if (u.length <= 3) return `${u[0]}***`;
  return `${u.slice(0, 2)}***${u.at(-1)}`;
}

/** Binds the ciphertext to its row: a blob copied onto another connection fails to open. */
export const sealSecret = (connectionId: string, secret: string, key: string) => encryptSecret(JSON.stringify({ c: connectionId, s: secret }), key);

export function openSecret(connectionId: string, blob: string, key: string): string {
  const { c, s } = JSON.parse(decryptSecret(blob, key)) as { c: string; s: string };
  if (c !== connectionId) throw new Error('Secret does not belong to this connection');
  return s;
}

/** Same 402 for manual connections and OAuth sign-ins. */
export function connectionLimitError(plan: 'FREE' | 'PRO') {
  return new HttpException(
    { statusCode: 402, error: 'Payment Required', message: `The ${plan === 'FREE' ? 'Free' : 'Pro'} plan allows ${PLAN_LIMITS[plan].connections} connections. Upgrade to add more.` },
    HttpStatus.PAYMENT_REQUIRED,
  );
}

interface Row {
  id: string; platform: Platform; label: string; username: string | null; secretEnc: string | null;
  status: ConnectionStatus; lastCheckedAt: Date | null; createdAt: Date; updatedAt: Date;
  authType?: 'PASSWORD' | 'OAUTH'; oauthEnc?: string | null; tokenExpiresAt?: Date | null; externalId?: string | null; scopes?: string[];
}

/**
 * The only shape a connection leaves the API in. The secret, OAuth tokens, their ciphertexts and the
 * provider account id never do. oauthConfigured says whether this server can (re)start sign-in for the row's platform.
 */
export function toPublic(r: Row, oauthConfigured = false) {
  return {
    id: r.id, platform: r.platform, label: r.label, username: maskUsername(r.username), hasSecret: !!r.secretEnc,
    status: r.status, lastCheckedAt: r.lastCheckedAt, createdAt: r.createdAt, updatedAt: r.updatedAt,
    authType: r.authType ?? 'PASSWORD', scopes: r.scopes ?? [], tokenExpiresAt: r.tokenExpiresAt ?? null, oauthConfigured,
  };
}
