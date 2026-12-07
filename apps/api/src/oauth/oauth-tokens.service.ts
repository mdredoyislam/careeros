import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Connection } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OAuthService } from './oauth.service';
import { expiryFrom, parseScopes, PROVIDER, type TokenResponse } from './providers';
import { REFRESH_LOCK, type RefreshLock } from './refresh-lock';
import { OAuthUnavailableError, type OAuthAccess, type OAuthTokens } from './tokens.contract';

/** Refresh this long before expiry so a token handed out is still good for the caller's request. */
const SKEW_MS = 60_000;
/** Longer than one refresh request (10 s timeout) so the lock can't lapse mid-refresh. */
const LOCK_TTL_MS = 15_000;
export const LOCK_WAIT = { pollMs: 200, maxMs: 8_000 };

const expiring = (c: Pick<Connection, 'tokenExpiresAt'>) => !!c.tokenExpiresAt && c.tokenExpiresAt.getTime() - Date.now() < SKEW_MS;

@Injectable()
export class OAuthTokensService implements OAuthTokens {
  private log = new Logger('OAuthTokens');
  /** First layer: one refresh per connection per process; concurrent callers here share it. */
  private inflight = new Map<string, Promise<string>>();

  constructor(
    private prisma: PrismaService, private oauth: OAuthService,
    /** Second layer, across processes (API + workers). Absent only in unit tests that don't need it. */
    @Optional() @Inject(REFRESH_LOCK) private lock?: RefreshLock,
  ) {}

  async accessToken(workspaceId: string, connectionId: string): Promise<OAuthAccess> {
    const c = await this.prisma.connection.findFirst({ where: { id: connectionId, workspaceId } });
    if (!c || c.authType !== 'OAUTH' || c.status !== 'CONNECTED') throw new OAuthUnavailableError('Connection is not a connected OAuth account');
    const p = this.oauth.slugOf(c.platform);
    const pair = this.oauth.openTokens(c);
    if (!p || !pair) throw new OAuthUnavailableError('Connection has no usable tokens');
    const out = (token: string): OAuthAccess => ({ token, provider: PROVIDER[p].enumName, externalId: c.externalId, scopes: c.scopes });

    if (!expiring(c)) return out(pair.a);
    if (!pair.r) {
      if (c.tokenExpiresAt!.getTime() > Date.now()) return out(pair.a); // still valid briefly, nothing to refresh with
      await this.markNeedsAttention(c);
      throw new OAuthUnavailableError('Access token expired; sign in again');
    }
    let job = this.inflight.get(c.id);
    if (!job) {
      job = this.refreshLocked(c).finally(() => this.inflight.delete(c.id));
      this.inflight.set(c.id, job);
    }
    return out(await job);
  }

  async invalidate(workspaceId: string, connectionId: string) {
    await this.prisma.connection.updateMany({ where: { id: connectionId, workspaceId, status: 'CONNECTED' }, data: { status: 'NEEDS_ATTENTION' } });
  }

  /**
   * Takes the cross-process lock, then refreshes from a fresh read of the row. A process that loses the race
   * waits for the winner and reuses the token it stored, so rotating refresh tokens (X) are spent exactly once.
   */
  private async refreshLocked(c: Connection): Promise<string> {
    if (!this.lock) return this.refreshFromRow(c);
    const deadline = Date.now() + LOCK_WAIT.maxMs;
    for (;;) {
      let owner: string | null;
      try {
        owner = await this.lock.acquire(c.id, LOCK_TTL_MS);
      } catch (e) {
        // Redis down: the queue is down too, so this is rare. The in-process layer still holds; go ahead.
        this.log.warn(`refresh lock unavailable (${(e as Error).name}); refreshing without it`);
        return this.refreshFromRow(c);
      }
      if (owner) {
        try {
          return await this.refreshFromRow(c);
        } finally {
          await this.lock.release(c.id, owner).catch(() => undefined);
        }
      }
      // Someone else is refreshing: wait, then use what they stored.
      await new Promise((r) => setTimeout(r, LOCK_WAIT.pollMs));
      const now = await this.reread(c);
      if (!expiring(now)) return this.oauth.openTokens(now)!.a;
      if (Date.now() > deadline) throw new OAuthUnavailableError('Token refresh is taking too long; try again');
    }
  }

  private async reread(c: Connection) {
    const now = await this.prisma.connection.findFirst({ where: { id: c.id, workspaceId: c.workspaceId } });
    if (!now || now.authType !== 'OAUTH' || now.status !== 'CONNECTED' || !this.oauth.openTokens(now)) {
      throw new OAuthUnavailableError('Connection is not a connected OAuth account');
    }
    return now;
  }

  /** Re-reads under the lock: another process may have refreshed between our first read and getting the lock. */
  private async refreshFromRow(first: Connection): Promise<string> {
    const c = await this.reread(first);
    const pair = this.oauth.openTokens(c)!;
    if (!expiring(c)) return pair.a;
    if (!pair.r) throw new OAuthUnavailableError('Access token expired; sign in again');
    return this.refresh(c, pair.r);
  }

  private async refresh(c: Connection, refreshToken: string): Promise<string> {
    const p = this.oauth.slugOf(c.platform)!;
    const d = PROVIDER[p];
    if (!this.oauth.configured(p)) throw new OAuthUnavailableError(`${d.name} sign-in is not configured on this server`);
    const res = await this.oauth.tokenRequest(p, { grant_type: 'refresh_token', refresh_token: refreshToken }).catch(() => null);
    if (!res) throw new OAuthUnavailableError('Provider unreachable');
    const err = typeof res.json.error === 'string' ? res.json.error : null;
    if ((err && d.revokedErrors.includes(err)) || res.status === 401) {
      // Last check before giving up on the grant: a refresh that raced us (lock unavailable) may have rotated the token.
      const now = await this.prisma.connection.findUnique({ where: { id: c.id } });
      if (now && now.oauthEnc !== c.oauthEnc && now.status === 'CONNECTED' && !expiring(now)) return this.oauth.openTokens(now)!.a;
      // Revoked or expired consent: only a fresh sign-in fixes it.
      await this.markNeedsAttention(c);
      throw new OAuthUnavailableError('Sign-in was revoked; reconnect the account');
    }
    if (res.status !== 200 || !res.json.access_token) throw new OAuthUnavailableError('Token refresh failed');
    const t = res.json as TokenResponse;
    // Some providers rotate the refresh token (X always does); keep the old one when they don't.
    await this.prisma.connection.update({
      where: { id: c.id },
      data: {
        oauthEnc: this.oauth.sealTokens(c.id, { a: t.access_token!, r: t.refresh_token ?? refreshToken }),
        tokenExpiresAt: expiryFrom(t), ...(t.scope ? { scopes: parseScopes(t.scope, c.scopes) } : {}),
      },
    });
    return t.access_token!;
  }

  private async markNeedsAttention(c: Connection) {
    await this.prisma.connection.updateMany({ where: { id: c.id, workspaceId: c.workspaceId }, data: { status: 'NEEDS_ATTENTION' } });
  }
}
