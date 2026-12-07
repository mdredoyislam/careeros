import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Connection } from '@prisma/client';
import type { Env } from '../config/env';
import { sealSecret } from '../connections/platforms';
import type { OAuthHttp } from './oauth-http';
import { OAuthService } from './oauth.service';
import { LOCK_WAIT, OAuthTokensService } from './oauth-tokens.service';
import type { RefreshLock } from './refresh-lock';
import { OAuthUnavailableError } from './tokens.contract';

const key = randomBytes(32).toString('hex');
const env: Partial<Env> = { ENCRYPTION_KEY: key, APP_URL: 'https://app.test', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsec', LINKEDIN_CLIENT_ID: '', LINKEDIN_CLIENT_SECRET: '', X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsec' };
const config = { get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>;

function setup(row: Partial<Connection>, postForm: jest.Mock, lock?: RefreshLock) {
  const conn = {
    id: 'c1', workspaceId: 'w1', platform: 'GMAIL', authType: 'OAUTH', status: 'CONNECTED', externalId: 'sub1', scopes: ['openid'],
    oauthEnc: sealSecret('c1', JSON.stringify({ a: 'old-access', r: 'refresh-1' }), key), tokenExpiresAt: new Date(Date.now() - 1000), ...row,
  } as Connection;
  const prisma = {
    connection: {
      findFirst: jest.fn(async ({ where }) => (where.id === conn.id && where.workspaceId === conn.workspaceId ? { ...conn } : null)),
      findUnique: jest.fn(async () => ({ ...conn })),
      update: jest.fn(async ({ data }) => Object.assign(conn, data)),
      updateMany: jest.fn(async ({ data }) => { Object.assign(conn, data); return { count: 1 }; }),
    },
  };
  const http = { postForm, getJson: jest.fn() } as unknown as OAuthHttp;
  const oauth = new OAuthService(prisma as never, {} as never, config, http, {} as never);
  return { conn, prisma, oauth, svc: new OAuthTokensService(prisma as never, oauth, lock) };
}

describe('OAuthTokensService', () => {
  it('returns a fresh token without calling the provider', async () => {
    const post = jest.fn();
    const { svc } = setup({ tokenExpiresAt: new Date(Date.now() + 3_600_000) }, post);
    await expect(svc.accessToken('w1', 'c1')).resolves.toMatchObject({ token: 'old-access', provider: 'GOOGLE', externalId: 'sub1' });
    expect(post).not.toHaveBeenCalled();
  });

  it('is scoped by workspace', async () => {
    const { svc } = setup({}, jest.fn());
    await expect(svc.accessToken('other', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
  });

  it('refreshes once for concurrent callers and persists sealed tokens', async () => {
    const post = jest.fn(async () => ({ status: 200, json: { access_token: 'new-access', expires_in: 3600 } }));
    const { svc, conn } = setup({}, post);
    const [a, b] = await Promise.all([svc.accessToken('w1', 'c1'), svc.accessToken('w1', 'c1')]);
    expect(a.token).toBe('new-access');
    expect(b.token).toBe('new-access');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ grant_type: 'refresh_token', refresh_token: 'refresh-1' })]);
    expect(conn.oauthEnc).not.toContain('new-access');
    expect(conn.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('marks NEEDS_ATTENTION on invalid_grant', async () => {
    const post = jest.fn(async () => ({ status: 400, json: { error: 'invalid_grant' } }));
    const { svc, conn } = setup({}, post);
    await expect(svc.accessToken('w1', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
    expect(conn.status).toBe('NEEDS_ATTENTION');
  });

  it('refuses password rows and non-connected rows', async () => {
    await expect(setup({ authType: 'PASSWORD' }, jest.fn()).svc.accessToken('w1', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
    await expect(setup({ status: 'DISABLED' }, jest.fn()).svc.accessToken('w1', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
  });

  it('refreshes X with HTTP Basic client auth and stores the rotated refresh token', async () => {
    const post = jest.fn(async () => ({ status: 200, json: { access_token: 'x-new', refresh_token: 'x-refresh-2', expires_in: 7200 } }));
    const { svc, conn, oauth } = setup({ platform: 'X', externalId: '42' }, post);
    await expect(svc.accessToken('w1', 'c1')).resolves.toMatchObject({ token: 'x-new', provider: 'X' });
    expect(post.mock.calls[0]).toEqual(['https://api.x.com/2/oauth2/token', { grant_type: 'refresh_token', refresh_token: 'refresh-1' }, 10_000, { id: 'xid', secret: 'xsec' }]);
    expect(oauth.openTokens(conn)).toEqual({ a: 'x-new', r: 'x-refresh-2' });
  });

  it('treats a spent X refresh token (invalid_request) as revoked', async () => {
    const post = jest.fn(async () => ({ status: 400, json: { error: 'invalid_request' } }));
    const { svc, conn } = setup({ platform: 'X' }, post);
    await expect(svc.accessToken('w1', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
    expect(conn.status).toBe('NEEDS_ATTENTION');
  });

  it('invalidate() marks a connected row NEEDS_ATTENTION', async () => {
    const { svc, prisma } = setup({}, jest.fn());
    await svc.invalidate('w1', 'c1');
    expect(prisma.connection.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', workspaceId: 'w1', status: 'CONNECTED' }, data: { status: 'NEEDS_ATTENTION' } });
  });

  describe('distributed lock', () => {
    const realWait = { ...LOCK_WAIT };
    beforeEach(() => { LOCK_WAIT.pollMs = 5; LOCK_WAIT.maxMs = 200; });
    afterAll(() => Object.assign(LOCK_WAIT, realWait));

    it('refreshes under the lock and releases it with the owner token', async () => {
      const lock = { acquire: jest.fn(async () => 'owner-1'), release: jest.fn(async () => undefined) };
      const post = jest.fn(async () => ({ status: 200, json: { access_token: 'new-access', expires_in: 3600 } }));
      const { svc } = setup({}, post, lock);
      await expect(svc.accessToken('w1', 'c1')).resolves.toMatchObject({ token: 'new-access' });
      expect(lock.acquire).toHaveBeenCalledWith('c1', 15_000);
      expect(lock.release).toHaveBeenCalledWith('c1', 'owner-1');
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('releases the lock even when the refresh fails', async () => {
      const lock = { acquire: jest.fn(async () => 'owner-1'), release: jest.fn(async () => undefined) };
      const { svc } = setup({}, jest.fn(async () => ({ status: 500, json: {} })), lock);
      await expect(svc.accessToken('w1', 'c1')).rejects.toBeInstanceOf(OAuthUnavailableError);
      expect(lock.release).toHaveBeenCalledWith('c1', 'owner-1');
    });

    it('waits for another process holding the lock and reuses the token it stored, without calling the provider', async () => {
      const post = jest.fn();
      let other: { conn: Connection; oauth: OAuthService } | undefined;
      let polls = 0;
      const lock = {
        acquire: jest.fn(async () => {
          // The other process finishes its refresh while we wait.
          if (++polls === 2) Object.assign(other!.conn, { oauthEnc: other!.oauth.sealTokens('c1', { a: 'from-other', r: 'refresh-2' }), tokenExpiresAt: new Date(Date.now() + 3_600_000) });
          return null;
        }),
        release: jest.fn(),
      };
      const s = setup({}, post, lock);
      other = s;
      await expect(s.svc.accessToken('w1', 'c1')).resolves.toMatchObject({ token: 'from-other' });
      expect(post).not.toHaveBeenCalled();
      expect(lock.release).not.toHaveBeenCalled();
    });

    it('re-reads under the lock: a row refreshed between the first read and acquiring is not refreshed again', async () => {
      const post = jest.fn();
      const s = setup({}, post, {
        acquire: jest.fn(async () => {
          Object.assign(s.conn, { oauthEnc: s.oauth.sealTokens('c1', { a: 'already-new', r: 'r2' }), tokenExpiresAt: new Date(Date.now() + 3_600_000) });
          return 'owner';
        }),
        release: jest.fn(async () => undefined),
      });
      await expect(s.svc.accessToken('w1', 'c1')).resolves.toMatchObject({ token: 'already-new' });
      expect(post).not.toHaveBeenCalled();
    });

    it('gives up after the wait budget if the holder never finishes', async () => {
      const { svc } = setup({}, jest.fn(), { acquire: jest.fn(async () => null), release: jest.fn() });
      await expect(svc.accessToken('w1', 'c1')).rejects.toThrow(/taking too long/);
    });

    it('falls back to the in-process layer when Redis is unreachable', async () => {
      const post = jest.fn(async () => ({ status: 200, json: { access_token: 'new-access', expires_in: 3600 } }));
      const { svc } = setup({}, post, { acquire: jest.fn(async () => { throw new Error('ECONNREFUSED'); }), release: jest.fn() });
      const [a, b] = await Promise.all([svc.accessToken('w1', 'c1'), svc.accessToken('w1', 'c1')]);
      expect([a.token, b.token]).toEqual(['new-access', 'new-access']);
      expect(post).toHaveBeenCalledTimes(1);
    });
  });
});
