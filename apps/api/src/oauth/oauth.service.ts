import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { can, withinLimit } from '@careeros/shared';
import { Prisma, type Connection } from '@prisma/client';
import { sha256, TokensService } from '../auth/tokens.service';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { connectionLimitError, openSecret, sealSecret } from '../connections/platforms';
import { PrismaService } from '../prisma/prisma.service';
import { OAuthHttp, type HttpResult } from './oauth-http';
import {
  buildAuthUrl, expiryFrom, FB_GRAPH_URL, grantedPermissions, landing, parseScopes, PROVIDER, randomToken, redirectUri, slugForPlatform, usablePages,
  type ProviderSlug, type TokenPair, type TokenResponse,
} from './providers';

/** One provider account to store as a Connection. Facebook yields one per Page the user manages. */
interface Account { externalId: string; username: string | null; label: string; scopes: string[]; tokens: TokenPair; expiresAt: Date | null }

const STATE_TTL_MS = 10 * 60_000;

/** A short, fixed error code for the landing URL. Never carries provider text. */
class Fail extends Error {
  constructor(public code: string, public workspaceId: string | null = null) { super(code); }
}

@Injectable()
export class OAuthService {
  private log = new Logger('OAuth');
  constructor(
    private prisma: PrismaService, private audit: AuditService, private config: ConfigService<Env, true>,
    private http: OAuthHttp, private tokens: TokensService,
  ) {}

  get key() { return this.config.get('ENCRYPTION_KEY', { infer: true }); }
  get appUrl() { return this.config.get('APP_URL', { infer: true }); }

  client(p: ProviderSlug) {
    const d = PROVIDER[p];
    return { id: this.config.get(d.env.id, { infer: true }) as string, secret: this.config.get(d.env.secret, { infer: true }) as string };
  }

  configured(p: ProviderSlug) { return !!this.client(p).id; }
  configuredForPlatform(platform: string) { const p = slugForPlatform(platform); return !!p && this.configured(p); }
  slugOf(platform: string) { return slugForPlatform(platform); }
  providers() {
    return { google: this.configured('google'), linkedin: this.configured('linkedin'), x: this.configured('x'), facebook: this.configured('facebook') };
  }

  /** POSTs to the provider's token endpoint, authenticating the client the way that provider wants. */
  tokenRequest(p: ProviderSlug, form: Record<string, string>): Promise<HttpResult<TokenResponse>> {
    const d = PROVIDER[p];
    const { id, secret } = this.client(p);
    return d.clientAuth === 'basic'
      ? this.http.postForm<TokenResponse>(d.tokenUrl, form, 10_000, { id, secret })
      : this.http.postForm<TokenResponse>(d.tokenUrl, { ...form, client_id: id, client_secret: secret });
  }

  sealTokens(connectionId: string, t: TokenPair) { return sealSecret(connectionId, JSON.stringify(t), this.key); }
  openTokens(c: Pick<Connection, 'id' | 'oauthEnc'>): TokenPair | null {
    if (!c.oauthEnc) return null;
    try { return JSON.parse(openSecret(c.id, c.oauthEnc, this.key)) as TokenPair; } catch { return null; }
  }

  async start(userId: string, workspaceId: string, p: ProviderSlug, connectionId?: string) {
    const d = PROVIDER[p];
    if (!this.configured(p)) throw new BadRequestException(`${d.name} sign-in is not configured on this server`);
    if (connectionId) {
      const c = await this.prisma.connection.findFirst({ where: { id: connectionId, workspaceId } });
      if (!c) throw new NotFoundException('Connection not found');
      if (c.platform !== d.platform) throw new BadRequestException(`That connection is not a ${d.accountLabel} account`);
    } else {
      await this.assertRoom(workspaceId);
    }
    const state = randomToken();
    const verifier = randomToken();
    // Pending sign-ins are short-lived; sweep stale ones here instead of running a cron.
    await this.prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } });
    await this.prisma.oAuthState.create({
      data: {
        stateHash: sha256(state), provider: d.enumName, workspaceId, userId, connectionId: connectionId ?? null,
        codeVerifierEnc: encryptSecret(verifier, this.key), expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });
    return { url: buildAuthUrl(p, this.client(p).id, this.appUrl, state, verifier) };
  }

  private async assertRoom(workspaceId: string) {
    const [ws, count] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      this.prisma.connection.count({ where: { workspaceId } }),
    ]);
    if (!withinLimit(ws.plan, 'connections', count)) throw connectionLimitError(ws.plan);
  }

  /** Returns the landing URL. Every failure maps to a short code; nothing here throws to the client. */
  async callback(p: ProviderSlug, q: { code?: string; state?: string; error?: string }, accessCookie: string | undefined): Promise<string> {
    try {
      const { workspaceId, note } = await this.complete(p, q, accessCookie);
      return landing(this.appUrl, workspaceId, { connected: p, note });
    } catch (e) {
      if (e instanceof Fail) return landing(this.appUrl, e.workspaceId, { error: e.code });
      this.log.error(`${p} callback failed: ${(e as Error).name}`); // name only: messages can echo provider payloads
      return landing(this.appUrl, null, { error: 'failed' });
    }
  }

  private async complete(p: ProviderSlug, q: { code?: string; state?: string; error?: string }, accessCookie: string | undefined) {
    const d = PROVIDER[p];
    if (!q.state || typeof q.state !== 'string') throw new Fail('invalid_state');
    const stateHash = sha256(q.state);
    // Atomic consume: of two racing callbacks with the same state, exactly one gets count 1.
    const { count } = await this.prisma.oAuthState.updateMany({
      where: { stateHash, provider: d.enumName, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() },
    });
    if (count !== 1) throw new Fail('invalid_state');
    const st = await this.prisma.oAuthState.findUniqueOrThrow({ where: { stateHash } });

    // The browser finishing the flow must be the user who started it, still allowed to manage connections.
    // Until this passes, failures land on /dashboard so the callback never confirms a workspace id.
    const payload = accessCookie ? await this.tokens.verifyAccess(accessCookie) : null;
    if (!payload || payload.sub !== st.userId) throw new Fail('session');
    const session = await this.prisma.session.findUnique({ where: { id: payload.sid }, include: { user: true } });
    if (!session || session.revokedAt || session.userId !== st.userId || session.user.status !== 'ACTIVE') throw new Fail('session');
    const m = await this.prisma.membership.findUnique({ where: { userId_workspaceId: { userId: st.userId, workspaceId: st.workspaceId } } });
    if (!m || !can(m.role, 'connections.manage')) throw new Fail('forbidden');
    const ws = st.workspaceId;

    if (q.error) throw new Fail(q.error === 'access_denied' ? 'denied' : 'provider_error', ws);
    if (!q.code || typeof q.code !== 'string' || !this.configured(p)) throw new Fail('provider_error', ws);

    if (p === 'facebook') return this.savePages(st, await this.facebookPages(q.code, ws));
    await this.saveOne(p, st, await this.account(p, q.code, decryptSecret(st.codeVerifierEnc, this.key), ws));
    return { workspaceId: ws };
  }

  /** Google, LinkedIn and X: code (+ PKCE verifier) for tokens, then one identity call. */
  private async account(p: Exclude<ProviderSlug, 'facebook'>, code: string, verifier: string, ws: string): Promise<Account> {
    const d = PROVIDER[p];
    const tok = await this.tokenRequest(p, {
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(this.appUrl, p), ...(d.pkce ? { code_verifier: verifier } : {}),
    }).catch(() => null);
    if (!tok || tok.status !== 200 || !tok.json.access_token) throw new Fail('exchange_failed', ws);
    const t = tok.json;
    const me = await this.http.getJson<{ sub?: string; email?: string; data?: { id?: string; username?: string } }>(d.userinfoUrl, t.access_token!).catch(() => null);
    if (!me || me.status !== 200) throw new Fail('identity_failed', ws);
    let externalId: string | undefined;
    let username: string | null;
    if (p === 'x') {
      // X has no email scope: the handle is the account's name here.
      externalId = typeof me.json.data?.id === 'string' ? me.json.data.id : undefined;
      const handle = me.json.data?.username;
      username = typeof handle === 'string' && /^\w{1,15}$/.test(handle) ? handle.toLowerCase() : null;
      if (!username) throw new Fail('identity_failed', ws);
    } else {
      externalId = me.json.sub ? String(me.json.sub) : undefined;
      username = typeof me.json.email === 'string' ? me.json.email.toLowerCase().slice(0, 254) : null;
    }
    if (!externalId) throw new Fail('identity_failed', ws);
    return {
      externalId, username, label: d.accountLabel, scopes: parseScopes(t.scope, d.scopes),
      tokens: { a: t.access_token!, ...(t.refresh_token ? { r: t.refresh_token } : {}) }, expiresAt: expiryFrom(t),
    };
  }

  /**
   * Facebook: code -> short-lived user token -> long-lived user token -> the Pages it manages, each with a Page token.
   * Page tokens from a long-lived user token don't expire, so there is nothing to refresh. The user token itself is never stored.
   * Facebook's web login flow has no PKCE; the code is bound to state plus the server-side app secret.
   */
  private async facebookPages(code: string, ws: string): Promise<Account[]> {
    const { id, secret } = this.client('facebook');
    const short = await this.http.getQuery<TokenResponse>(PROVIDER.facebook.tokenUrl, {
      client_id: id, client_secret: secret, redirect_uri: redirectUri(this.appUrl, 'facebook'), code,
    }).catch(() => null);
    if (!short || short.status !== 200 || !short.json.access_token) throw new Fail('exchange_failed', ws);
    const long = await this.http.getQuery<TokenResponse>(PROVIDER.facebook.tokenUrl, {
      grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: short.json.access_token,
    }).catch(() => null);
    if (!long || long.status !== 200 || !long.json.access_token) throw new Fail('exchange_failed', ws);
    const userToken = long.json.access_token;
    const [perms, pages] = await Promise.all([
      this.http.getJson<{ data?: unknown }>(`${FB_GRAPH_URL}/me/permissions`, userToken).catch(() => null),
      this.http.getJson<{ data?: unknown }>(`${PROVIDER.facebook.userinfoUrl}?fields=id,name,access_token,tasks&limit=100`, userToken).catch(() => null),
    ]);
    if (!perms || perms.status !== 200 || !pages || pages.status !== 200) throw new Fail('identity_failed', ws);
    const scopes = grantedPermissions(perms.json.data);
    const list = usablePages(pages.json.data);
    if (!list.length) throw new Fail('no_pages', ws);
    return list.map((pg) => ({
      externalId: pg.id, username: pg.name.slice(0, 254), label: pg.name.slice(0, 60) || 'Facebook Page', scopes,
      tokens: { a: pg.access_token }, expiresAt: null,
    }));
  }

  private fields(p: ProviderSlug, a: Account) {
    const status: 'CONNECTED' | 'NEEDS_ATTENTION' = a.scopes.includes(PROVIDER[p].requiredScope) ? 'CONNECTED' : 'NEEDS_ATTENTION';
    return { authType: 'OAUTH' as const, username: a.username, externalId: a.externalId, scopes: a.scopes, status, tokenExpiresAt: a.expiresAt, lastCheckedAt: new Date() };
  }

  private async createRow(p: ProviderSlug, ws: string, userId: string, a: Account) {
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.connection.create({ data: { ...this.fields(p, a), workspaceId: ws, platform: PROVIDER[p].platform, label: a.label, createdById: userId } });
      return tx.connection.update({ where: { id: c.id }, data: { oauthEnc: this.sealTokens(c.id, a.tokens) } });
    });
  }

  private async updateRow(p: ProviderSlug, existing: Connection, a: Account) {
    // Providers may omit the refresh token on re-consent; keep the one we had.
    const r = a.tokens.r ?? this.openTokens(existing)?.r;
    return this.prisma.connection.update({
      where: { id: existing.id }, data: { ...this.fields(p, a), oauthEnc: this.sealTokens(existing.id, { a: a.tokens.a, ...(r ? { r } : {}) }) },
    });
  }

  private async recordConnected(p: ProviderSlug, userId: string, row: Connection, reauthorised: boolean) {
    await this.audit.record({
      action: 'connection.oauth_connected', actorId: userId, workspaceId: row.workspaceId, target: row.id,
      metadata: { platform: row.platform, provider: PROVIDER[p].enumName, scopes: row.scopes, reauthorised, status: row.status },
    });
  }

  private async hasRoom(ws: string) {
    const w = await this.prisma.workspace.findUniqueOrThrow({ where: { id: ws } });
    return withinLimit(w.plan, 'connections', await this.prisma.connection.count({ where: { workspaceId: ws } }));
  }

  private async saveOne(p: ProviderSlug, st: { workspaceId: string; userId: string; connectionId: string | null }, a: Account) {
    const ws = st.workspaceId;
    const platform = PROVIDER[p].platform;
    const existing = st.connectionId
      ? await this.prisma.connection.findFirst({ where: { id: st.connectionId, workspaceId: ws } })
      : await this.prisma.connection.findFirst({
        // Same account signed in again (by provider id), or a saved-password row for the same username, which sign-in takes over.
        where: { workspaceId: ws, platform, OR: [{ authType: 'OAUTH', externalId: a.externalId }, ...(a.username ? [{ username: a.username }] : [])] },
      });
    if (st.connectionId && !existing) throw new Fail('not_found', ws);
    let row: Connection;
    try {
      if (existing) row = await this.updateRow(p, existing, a);
      else {
        if (!(await this.hasRoom(ws))) throw new Fail('plan_limit', ws);
        row = await this.createRow(p, ws, st.userId, a);
      }
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new Fail('duplicate', ws);
      throw e;
    }
    await this.recordConnected(p, st.userId, row, !!existing);
  }

  /**
   * One Connection per Facebook Page (externalId = Page id, token = Page token). Existing Page rows are refreshed;
   * new Pages are added while the plan has room. A reconnect only refreshes rows: it never adds Pages.
   */
  private async savePages(st: { workspaceId: string; userId: string; connectionId: string | null }, pages: Account[]): Promise<{ workspaceId: string; note?: string }> {
    const ws = st.workspaceId;
    const rows = await this.prisma.connection.findMany({ where: { workspaceId: ws, platform: 'FACEBOOK', authType: 'OAUTH' } });
    if (st.connectionId) {
      const target = rows.find((r) => r.id === st.connectionId);
      if (!target) throw new Fail('not_found', ws);
      if (!pages.some((pg) => pg.externalId === target.externalId)) throw new Fail('page_missing', ws);
    }
    let saved = 0;
    let skipped = 0;
    for (const pg of pages) {
      const existing = rows.find((r) => r.externalId === pg.externalId);
      try {
        if (existing) {
          await this.recordConnected('facebook', st.userId, await this.updateRow('facebook', existing, pg), true);
          saved++;
        } else if (st.connectionId) {
          continue;
        } else if (await this.hasRoom(ws)) {
          await this.recordConnected('facebook', st.userId, await this.createRow('facebook', ws, st.userId, pg), false);
          saved++;
        } else {
          skipped++;
        }
      } catch (e) {
        // Two Pages with the same name collide on (workspace, platform, username): keep going with the rest.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') { skipped++; continue; }
        throw e;
      }
    }
    if (!saved) throw new Fail(skipped ? 'plan_limit' : 'duplicate', ws);
    return { workspaceId: ws, note: skipped ? 'pages_skipped' : undefined };
  }

  /** Best effort: the row is deleted whatever the provider says. */
  async revoke(c: Connection) {
    const p = slugForPlatform(c.platform);
    const t = this.openTokens(c);
    if (!p || !t || !this.configured(p)) return;
    const d = PROVIDER[p];
    if (!d.revokeUrl) return;
    const { id, secret } = this.client(p);
    const send = p === 'google' ? this.http.postForm(d.revokeUrl, { token: t.r ?? t.a }, 5_000)
      : d.clientAuth === 'basic' ? this.http.postForm(d.revokeUrl, { token: t.r ?? t.a, token_type_hint: t.r ? 'refresh_token' : 'access_token' }, 5_000, { id, secret })
      : this.http.postForm(d.revokeUrl, { token: t.a, client_id: id, client_secret: secret }, 5_000);
    await send.catch(() => undefined);
  }
}
