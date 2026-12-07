// OAuth sign-in e2e. Provider HTTP is replaced with a fake via overrideProvider(OAuthHttp); everything else is real.
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { sha256 } from '../src/auth/tokens.service';
import { openSecret } from '../src/connections/platforms';
import { OAuthHttp } from '../src/oauth/oauth-http';
import { OAUTH_TOKENS, OAuthUnavailableError, type OAuthTokens } from '../src/oauth/tokens.contract';
import { PrismaService } from '../src/prisma/prisma.service';

// Copied from ./helpers rather than imported: helpers imports AppModule at load time, before the env below is set.
const H = { 'X-Requested-With': 'careeros' };
async function signup(a0: INestApplication, name: string, email: string) {
  const a = request.agent(a0.getHttpServer());
  const res = await a.post('/api/auth/register').set(H).send({ name, email, password: 'Str0ng-Passw0rd' }).expect(201);
  return { a, me: res.body, ws: res.body.workspaces[0].id as string };
}
async function addMember(p: PrismaService, workspaceId: string, email: string, role: 'ADMIN' | 'MEMBER' | 'VIEWER') {
  const user = await p.user.findUniqueOrThrow({ where: { email } });
  await p.membership.create({ data: { userId: user.id, workspaceId, role } });
}

const ACCESS = 'ya29.ACCESS-token-value';
const REFRESH = '1//REFRESH-token-value';
const fake = { postForm: jest.fn(), getJson: jest.fn(), getQuery: jest.fn() };

let app: INestApplication;
let prisma: PrismaService;
let appUrl: string;
let owner: Awaited<ReturnType<typeof signup>>;
let viewer: Awaited<ReturnType<typeof signup>>;
let other: Awaited<ReturnType<typeof signup>>;

beforeAll(async () => {
  // Google, X and Facebook on, LinkedIn off. ConfigModule.forRoot reads env when app.module is first imported, so set it first and import after.
  process.env.GOOGLE_CLIENT_ID = 'test-google-id.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret';
  process.env.LINKEDIN_CLIENT_ID = '';
  process.env.LINKEDIN_CLIENT_SECRET = '';
  process.env.X_CLIENT_ID = 'test-x-client-id';
  process.env.X_CLIENT_SECRET = 'test-x-client-secret';
  process.env.FACEBOOK_APP_ID = '1234567890';
  process.env.FACEBOOK_APP_SECRET = 'test-fb-app-secret';
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  const { AppModule } = await import('../src/app.module');
  const { configureApp } = await import('../src/main');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(OAuthHttp).useValue(fake).compile();
  app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');
  appUrl = app.get(ConfigService).get<string>('APP_URL')!;
  owner = await signup(app, 'OAuth Owner', 'oauth-owner@oauth.test');
  viewer = await signup(app, 'OAuth Viewer', 'oauth-viewer@oauth.test');
  other = await signup(app, 'OAuth Other', 'oauth-other@oauth.test');
  await addMember(prisma, owner.ws, 'oauth-viewer@oauth.test', 'VIEWER');
  await addMember(prisma, owner.ws, 'oauth-other@oauth.test', 'ADMIN');
});

afterAll(async () => { await app?.close(); });

beforeEach(() => {
  fake.postForm.mockReset().mockResolvedValue({
    status: 200, json: { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3599, scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly', token_type: 'Bearer' },
  });
  fake.getJson.mockReset().mockResolvedValue({ status: 200, json: { sub: 'google-sub-42', email: 'Rina@Gmail.com', email_verified: true } });
  fake.getQuery.mockReset();
});

const start = (a: ReturnType<typeof request.agent>, body: object = {}, provider = 'google') =>
  a.post(`/api/workspaces/${owner.ws}/oauth/${provider}/start`).set(H).send(body);
const stateOf = (url: string) => new URL(url).searchParams.get('state')!;
const callback = (a: ReturnType<typeof request.agent>, qs: string, provider = 'google') => a.get(`/api/oauth/${provider}/callback?${qs}`).expect(302);

describe('oauth', () => {
  let connId: string;

  it('reports which providers are configured, to signed-in users only', async () => {
    await request(app.getHttpServer()).get('/api/oauth/providers').expect(401);
    expect((await viewer.a.get('/api/oauth/providers').expect(200)).body).toEqual({ google: true, linkedin: false, x: true, facebook: true });
  });

  it('start returns a Google URL with state and an S256 code_challenge', async () => {
    const res = await start(owner.a).expect(200);
    const u = new URL(res.body.url);
    expect(u.origin).toBe('https://accounts.google.com');
    expect(u.searchParams.get('state')).toMatch(/^[\w-]{43}$/);
    expect(u.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe(`${appUrl}/api/oauth/google/callback`);
    const st = await prisma.oAuthState.findUniqueOrThrow({ where: { stateHash: sha256(u.searchParams.get('state')!) } });
    expect(st.codeVerifierEnc).toMatch(/^v1\./);
    expect(st.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
  });

  it('validates provider and body', async () => {
    await start(owner.a, {}, 'github').expect(404);
    const res = await start(owner.a, {}, 'linkedin').expect(400);
    expect(res.body.message).toBe('LinkedIn sign-in is not configured on this server');
    await start(owner.a, { redirect: 'https://evil.com' }).expect(400);
  });

  it('a VIEWER cannot start; an outsider sees 404', async () => {
    await start(viewer.a).expect(403);
    await other.a.post(`/api/workspaces/${other.ws}/oauth/google/start`).set(H).send({}).expect(200); // own workspace is fine
    const outsider = await signup(app, 'OAuth Outsider', 'oauth-outsider@oauth.test');
    await start(outsider.a).expect(404);
  });

  it('the full callback creates a CONNECTED Gmail connection without leaking tokens', async () => {
    const state = stateOf((await start(owner.a).expect(200)).body.url);
    const res = await callback(owner.a, `code=auth-code-1&state=${encodeURIComponent(state)}`);
    expect(res.headers.location).toBe(`${appUrl}/w/${owner.ws}/connections?connected=google`);
    expect(JSON.stringify(res.headers)).not.toContain(ACCESS);

    const exchange = fake.postForm.mock.calls[0];
    expect(exchange[0]).toBe('https://oauth2.googleapis.com/token');
    expect(exchange[1]).toMatchObject({ grant_type: 'authorization_code', code: 'auth-code-1', redirect_uri: `${appUrl}/api/oauth/google/callback` });
    expect(exchange[1].code_verifier).toMatch(/^[\w-]{43}$/);
    expect(fake.getJson).toHaveBeenCalledWith('https://openidconnect.googleapis.com/v1/userinfo', ACCESS);

    const row = await prisma.connection.findFirstOrThrow({ where: { workspaceId: owner.ws, platform: 'GMAIL' } });
    connId = row.id;
    expect(row).toMatchObject({ authType: 'OAUTH', status: 'CONNECTED', username: 'rina@gmail.com', externalId: 'google-sub-42' });
    expect(row.scopes).toContain('https://www.googleapis.com/auth/gmail.readonly');
    expect(row.oauthEnc).not.toContain(ACCESS);
    const key = app.get(ConfigService).get<string>('ENCRYPTION_KEY')!;
    expect(JSON.parse(openSecret(row.id, row.oauthEnc!, key))).toEqual({ a: ACCESS, r: REFRESH });

    const list = await viewer.a.get(`/api/workspaces/${owner.ws}/connections`).expect(200);
    const pub = list.body.find((c: { id: string }) => c.id === connId);
    expect(pub).toMatchObject({ authType: 'OAUTH', status: 'CONNECTED', username: 'r***@gmail.com', oauthConfigured: true });
    expect(pub).not.toHaveProperty('externalId');
    expect(JSON.stringify(list.body)).not.toMatch(new RegExp(`${ACCESS}|${REFRESH}|google-sub-42|v1\\.`));

    const logs = await prisma.auditLog.findMany({ where: { workspaceId: owner.ws } });
    expect(logs.map((l) => l.action)).toContain('connection.oauth_connected');
    expect(JSON.stringify(logs)).not.toMatch(new RegExp(`${ACCESS}|${REFRESH}|auth-code-1`));
  });

  it('replaying a used state fails', async () => {
    const state = stateOf((await start(owner.a).expect(200)).body.url);
    await callback(owner.a, `code=c&state=${state}`);
    fake.postForm.mockClear();
    const res = await callback(owner.a, `code=c&state=${state}`);
    expect(res.headers.location).toBe(`${appUrl}/dashboard?oauth_error=invalid_state`);
    expect(fake.postForm).not.toHaveBeenCalled();
  });

  it('an expired state fails', async () => {
    const state = stateOf((await start(owner.a).expect(200)).body.url);
    await prisma.oAuthState.update({ where: { stateHash: sha256(state) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await callback(owner.a, `code=c&state=${state}`)).headers.location).toMatch(/oauth_error=invalid_state$/);
    expect(fake.postForm).not.toHaveBeenCalled();
  });

  it('a different signed-in user cannot finish the flow, and an anonymous browser cannot either', async () => {
    const state = stateOf((await start(owner.a).expect(200)).body.url);
    const res = await callback(other.a, `code=c&state=${state}`);
    expect(res.headers.location).toBe(`${appUrl}/dashboard?oauth_error=session`); // no workspace id revealed
    const s2 = stateOf((await start(owner.a).expect(200)).body.url);
    expect((await callback(request.agent(app.getHttpServer()), `code=c&state=${s2}`)).headers.location).toMatch(/oauth_error=session$/);
    expect(fake.postForm).not.toHaveBeenCalled();
  });

  it('a user demoted after starting is refused', async () => {
    const state = stateOf((await other.a.post(`/api/workspaces/${owner.ws}/oauth/google/start`).set(H).send({}).expect(200)).body.url);
    const otherUser = await prisma.user.findUniqueOrThrow({ where: { email: 'oauth-other@oauth.test' } });
    await prisma.membership.update({ where: { userId_workspaceId: { userId: otherUser.id, workspaceId: owner.ws } }, data: { role: 'VIEWER' } });
    expect((await callback(other.a, `code=c&state=${state}`)).headers.location).toMatch(/oauth_error=forbidden$/);
    await prisma.membership.update({ where: { userId_workspaceId: { userId: otherUser.id, workspaceId: owner.ws } }, data: { role: 'ADMIN' } });
  });

  it('never redirects off APP_URL', async () => {
    for (const qs of ['state=bogus&redirect_uri=https://evil.com', 'error=access_denied&state=x&next=//evil.com', '', 'state=%2F%2Fevil.com']) {
      const loc = (await callback(owner.a, qs)).headers.location as string;
      expect(loc.startsWith(`${appUrl}/`)).toBe(true);
      expect(new URL(loc).origin).toBe(new URL(appUrl).origin);
    }
    await owner.a.get('/api/oauth/evil/callback?state=x').expect(404);
  });

  it('maps provider errors and a denied consent to short codes', async () => {
    const s1 = stateOf((await start(owner.a).expect(200)).body.url);
    expect((await callback(owner.a, `error=access_denied&state=${s1}`)).headers.location).toBe(`${appUrl}/w/${owner.ws}/connections?oauth_error=denied`);
    fake.postForm.mockResolvedValueOnce({ status: 400, json: { error: 'invalid_grant', error_description: `secret ${ACCESS}` } });
    const s2 = stateOf((await start(owner.a).expect(200)).body.url);
    const loc = (await callback(owner.a, `code=bad&state=${s2}`)).headers.location;
    expect(loc).toMatch(/oauth_error=exchange_failed$/);
    expect(loc).not.toContain(ACCESS);
  });

  it('enforces the plan limit with 402 for new connections, not for reconnects', async () => {
    await owner.a.post(`/api/workspaces/${owner.ws}/connections`).set(H).send({ platform: 'UPWORK', label: 'Up', username: 'rinadas' }).expect(201);
    const res = await start(owner.a).expect(402);
    expect(res.body.message).toMatch(/Free plan allows 2 connections/);
    await start(owner.a, { connectionId: connId }).expect(200);
  });

  it('reconnect updates the same row and keeps the refresh token if none is reissued', async () => {
    fake.postForm.mockResolvedValueOnce({ status: 200, json: { access_token: 'ya29.second', expires_in: 3599, scope: 'openid https://www.googleapis.com/auth/gmail.readonly' } });
    const state = stateOf((await start(owner.a, { connectionId: connId }).expect(200)).body.url);
    expect((await callback(owner.a, `code=c2&state=${state}`)).headers.location).toMatch(/connected=google$/);
    expect(await prisma.connection.count({ where: { workspaceId: owner.ws, platform: 'GMAIL' } })).toBe(1);
    const row = await prisma.connection.findUniqueOrThrow({ where: { id: connId } });
    expect(JSON.parse(openSecret(connId, row.oauthEnc!, app.get(ConfigService).get<string>('ENCRYPTION_KEY')!))).toEqual({ a: 'ya29.second', r: REFRESH });
  });

  it('password-only actions are refused on an OAuth row', async () => {
    await owner.a.post(`/api/workspaces/${owner.ws}/connections/${connId}/secret`).set(H).send({ secret: 'x' }).expect(400);
  });

  it('refreshes an expiring token once and hands it to consumers', async () => {
    await prisma.connection.update({ where: { id: connId }, data: { tokenExpiresAt: new Date(Date.now() + 5_000) } });
    fake.postForm.mockResolvedValue({ status: 200, json: { access_token: 'ya29.refreshed', expires_in: 3599 } });
    const tokens = app.get<OAuthTokens>(OAUTH_TOKENS);
    const [a, b] = await Promise.all([tokens.accessToken(owner.ws, connId), tokens.accessToken(owner.ws, connId)]);
    expect(a).toMatchObject({ token: 'ya29.refreshed', provider: 'GOOGLE', externalId: 'google-sub-42' });
    expect(b.token).toBe('ya29.refreshed');
    expect(fake.postForm).toHaveBeenCalledTimes(1);
    expect(fake.postForm.mock.calls[0][1]).toMatchObject({ grant_type: 'refresh_token', refresh_token: REFRESH });
    const row = await prisma.connection.findUniqueOrThrow({ where: { id: connId } });
    expect(row.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 3_000_000);
    await expect(tokens.accessToken(other.ws, connId)).rejects.toBeInstanceOf(OAuthUnavailableError); // workspace-scoped
  });

  it('check on an OAuth row verifies the grant', async () => {
    const res = await owner.a.post(`/api/workspaces/${owner.ws}/connections/${connId}/check`).set(H).expect(200);
    expect(res.body).toMatchObject({ status: 'CONNECTED', issues: [] });
  });

  it('invalid_grant on refresh marks the connection NEEDS_ATTENTION', async () => {
    await prisma.connection.update({ where: { id: connId }, data: { tokenExpiresAt: new Date(Date.now() - 1_000) } });
    fake.postForm.mockResolvedValue({ status: 400, json: { error: 'invalid_grant' } });
    await expect(app.get<OAuthTokens>(OAUTH_TOKENS).accessToken(owner.ws, connId)).rejects.toBeInstanceOf(OAuthUnavailableError);
    expect((await prisma.connection.findUniqueOrThrow({ where: { id: connId } })).status).toBe('NEEDS_ATTENTION');
    const check = await owner.a.post(`/api/workspaces/${owner.ws}/connections/${connId}/check`).set(H).expect(200);
    expect(check.body.status).toBe('NEEDS_ATTENTION');
    expect(check.body.issues.length).toBe(1);
  });

  it('delete revokes at Google (best effort) and removes the row', async () => {
    fake.postForm.mockRejectedValue(new Error('network down')); // must not block the delete
    await owner.a.delete(`/api/workspaces/${owner.ws}/connections/${connId}`).set(H).expect(204);
    expect(fake.postForm).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', { token: expect.any(String) }, 5_000);
    expect(await prisma.connection.findUnique({ where: { id: connId } })).toBeNull();
  });
});

describe('oauth: X and Facebook', () => {
  let pro: Awaited<ReturnType<typeof signup>>;
  const key = () => app.get(ConfigService).get<string>('ENCRYPTION_KEY')!;
  const startIn = (provider: string, body: object = {}) => pro.a.post(`/api/workspaces/${pro.ws}/oauth/${provider}/start`).set(H).send(body);

  beforeAll(async () => {
    pro = await signup(app, 'Social Owner', 'oauth-social@oauth.test');
    await prisma.workspace.update({ where: { id: pro.ws }, data: { plan: 'PRO' } });
  });

  describe('X', () => {
    const X_ACCESS = 'x-access-token-value';
    const X_REFRESH = 'x-refresh-token-value';
    let xId: string;
    beforeEach(() => {
      fake.postForm.mockResolvedValue({ status: 200, json: { token_type: 'bearer', access_token: X_ACCESS, refresh_token: X_REFRESH, expires_in: 7200, scope: 'tweet.read tweet.write users.read offline.access' } });
      fake.getJson.mockResolvedValue({ status: 200, json: { data: { id: '2244994945', name: 'Rina', username: 'RinaCodes' } } });
    });

    it('start uses x.com with PKCE S256', async () => {
      const u = new URL((await startIn('x').expect(200)).body.url);
      expect(u.origin + u.pathname).toBe('https://x.com/i/oauth2/authorize');
      expect(u.searchParams.get('code_challenge_method')).toBe('S256');
      expect(u.searchParams.get('scope')).toBe('tweet.read tweet.write users.read offline.access');
      expect(u.searchParams.get('redirect_uri')).toBe(`${appUrl}/api/oauth/x/callback`);
    });

    it('callback exchanges with HTTP Basic client auth and stores the handle as username', async () => {
      const state = stateOf((await startIn('x').expect(200)).body.url);
      const res = await callback(pro.a, `code=x-code&state=${state}`, 'x');
      expect(res.headers.location).toBe(`${appUrl}/w/${pro.ws}/connections?connected=x`);
      const [url, form, , basic] = fake.postForm.mock.calls[0];
      expect(url).toBe('https://api.x.com/2/oauth2/token');
      expect(form).toMatchObject({ grant_type: 'authorization_code', code: 'x-code', redirect_uri: `${appUrl}/api/oauth/x/callback`, code_verifier: expect.stringMatching(/^[\w-]{43}$/) });
      expect(form).not.toHaveProperty('client_secret');
      expect(basic).toEqual({ id: 'test-x-client-id', secret: 'test-x-client-secret' });
      expect(fake.getJson).toHaveBeenCalledWith('https://api.x.com/2/users/me', X_ACCESS);
      const row = await prisma.connection.findFirstOrThrow({ where: { workspaceId: pro.ws, platform: 'X' } });
      xId = row.id;
      expect(row).toMatchObject({ authType: 'OAUTH', status: 'CONNECTED', username: 'rinacodes', externalId: '2244994945', label: 'X' });
      expect(row.scopes).toContain('tweet.write');
      expect(JSON.parse(openSecret(row.id, row.oauthEnc!, key()))).toEqual({ a: X_ACCESS, r: X_REFRESH });
    });

    it('signing in again with the same X account updates the row instead of adding one', async () => {
      const state = stateOf((await startIn('x').expect(200)).body.url);
      await callback(pro.a, `code=x-code-2&state=${state}`, 'x');
      expect(await prisma.connection.count({ where: { workspaceId: pro.ws, platform: 'X' } })).toBe(1);
    });

    it('a grant without tweet.write is stored NEEDS_ATTENTION', async () => {
      fake.postForm.mockResolvedValueOnce({ status: 200, json: { access_token: X_ACCESS, expires_in: 7200, scope: 'tweet.read users.read' } });
      const state = stateOf((await startIn('x', { connectionId: xId }).expect(200)).body.url);
      await callback(pro.a, `code=c&state=${state}`, 'x');
      expect((await prisma.connection.findUniqueOrThrow({ where: { id: xId } })).status).toBe('NEEDS_ATTENTION');
      // Restore for the next test.
      const s2 = stateOf((await startIn('x', { connectionId: xId }).expect(200)).body.url);
      await callback(pro.a, `code=c&state=${s2}`, 'x');
      expect((await prisma.connection.findUniqueOrThrow({ where: { id: xId } })).status).toBe('CONNECTED');
    });

    it('refresh uses Basic auth, keeps the rotated refresh token, and runs once across concurrent callers', async () => {
      await prisma.connection.update({ where: { id: xId }, data: { tokenExpiresAt: new Date(Date.now() + 5_000) } });
      fake.postForm.mockReset().mockResolvedValue({ status: 200, json: { access_token: 'x-access-2', refresh_token: 'x-refresh-2', expires_in: 7200 } });
      const tokens = app.get<OAuthTokens>(OAUTH_TOKENS);
      const [a, b] = await Promise.all([tokens.accessToken(pro.ws, xId), tokens.accessToken(pro.ws, xId)]);
      expect([a.token, b.token]).toEqual(['x-access-2', 'x-access-2']);
      expect(a).toMatchObject({ provider: 'X', externalId: '2244994945' });
      expect(fake.postForm).toHaveBeenCalledTimes(1);
      expect(fake.postForm.mock.calls[0]).toEqual(['https://api.x.com/2/oauth2/token', { grant_type: 'refresh_token', refresh_token: X_REFRESH }, 10_000, { id: 'test-x-client-id', secret: 'test-x-client-secret' }]);
      const row = await prisma.connection.findUniqueOrThrow({ where: { id: xId } });
      expect(JSON.parse(openSecret(xId, row.oauthEnc!, key()))).toEqual({ a: 'x-access-2', r: 'x-refresh-2' });
    });

    it('delete revokes at X with Basic auth', async () => {
      fake.postForm.mockReset().mockResolvedValue({ status: 200, json: { revoked: true } });
      await pro.a.delete(`/api/workspaces/${pro.ws}/connections/${xId}`).set(H).expect(204);
      expect(fake.postForm).toHaveBeenCalledWith('https://api.x.com/2/oauth2/revoke', { token: 'x-refresh-2', token_type_hint: 'refresh_token' }, 5_000, { id: 'test-x-client-id', secret: 'test-x-client-secret' });
    });
  });

  describe('Facebook Pages', () => {
    const SHORT = 'fb-short-user-token';
    const LONG = 'fb-long-user-token';
    const pagesJson = (pages: object[]) => ({ status: 200, json: { data: pages } });
    const perms = { status: 200, json: { data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }] } };
    const mockFb = (pages: object[]) => {
      fake.getQuery.mockReset()
        .mockResolvedValueOnce({ status: 200, json: { access_token: SHORT, token_type: 'bearer', expires_in: 5000 } })
        .mockResolvedValueOnce({ status: 200, json: { access_token: LONG, token_type: 'bearer', expires_in: 5183944 } });
      fake.getJson.mockReset().mockImplementation(async (url: string) => (url.includes('/me/permissions') ? perms : pagesJson(pages)));
    };

    it('start uses the versioned login dialog with Page scopes and no PKCE', async () => {
      const u = new URL((await startIn('facebook').expect(200)).body.url);
      expect(u.origin + u.pathname).toMatch(/^https:\/\/www\.facebook\.com\/v\d+\.0\/dialog\/oauth$/);
      expect(u.searchParams.get('scope')).toBe('pages_show_list,pages_manage_posts,pages_read_engagement');
      expect(u.searchParams.has('code_challenge')).toBe(false);
      expect(u.searchParams.get('state')).toMatch(/^[\w-]{43}$/);
    });

    it('creates one connection per postable Page, storing only Page tokens', async () => {
      mockFb([
        { id: '101', name: 'Rina Codes', access_token: 'page-token-101', tasks: ['CREATE_CONTENT', 'MANAGE'] },
        { id: '102', name: 'Rina Talks', access_token: 'page-token-102', tasks: ['CREATE_CONTENT'] },
        { id: '103', name: 'Read only', access_token: 'page-token-103', tasks: ['ANALYZE'] },
      ]);
      const state = stateOf((await startIn('facebook').expect(200)).body.url);
      const res = await callback(pro.a, `code=fb-code&state=${state}`, 'facebook');
      expect(res.headers.location).toBe(`${appUrl}/w/${pro.ws}/connections?connected=facebook`);
      expect(fake.getQuery.mock.calls[0][1]).toEqual({ client_id: '1234567890', client_secret: 'test-fb-app-secret', redirect_uri: `${appUrl}/api/oauth/facebook/callback`, code: 'fb-code' });
      expect(fake.getQuery.mock.calls[1][1]).toMatchObject({ grant_type: 'fb_exchange_token', fb_exchange_token: SHORT });
      expect(fake.getJson).toHaveBeenCalledWith(expect.stringMatching(/\/me\/accounts\?fields=id,name,access_token,tasks/), LONG);
      const rows = await prisma.connection.findMany({ where: { workspaceId: pro.ws, platform: 'FACEBOOK' }, orderBy: { externalId: 'asc' } });
      expect(rows.map((r) => [r.externalId, r.username, r.label, r.status])).toEqual([['101', 'Rina Codes', 'Rina Codes', 'CONNECTED'], ['102', 'Rina Talks', 'Rina Talks', 'CONNECTED']]);
      expect(JSON.parse(openSecret(rows[0].id, rows[0].oauthEnc!, key()))).toEqual({ a: 'page-token-101' });
      expect(rows[0].tokenExpiresAt).toBeNull();
      expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${SHORT}|${LONG}|page-token`));
      const list = await pro.a.get(`/api/workspaces/${pro.ws}/connections`).expect(200);
      expect(JSON.stringify(list.body)).not.toMatch(/page-token|fb-long|101/);
    });

    it('signing in again refreshes existing Page rows instead of duplicating them', async () => {
      mockFb([{ id: '101', name: 'Rina Codes', access_token: 'page-token-101b', tasks: ['CREATE_CONTENT'] }]);
      const state = stateOf((await startIn('facebook').expect(200)).body.url);
      await callback(pro.a, `code=fb-code-2&state=${state}`, 'facebook');
      expect(await prisma.connection.count({ where: { workspaceId: pro.ws, platform: 'FACEBOOK' } })).toBe(2);
      const row = await prisma.connection.findFirstOrThrow({ where: { workspaceId: pro.ws, externalId: '101' } });
      expect(JSON.parse(openSecret(row.id, row.oauthEnc!, key()))).toEqual({ a: 'page-token-101b' });
    });

    it('reconnecting a Page that is no longer managed fails with page_missing', async () => {
      const row = await prisma.connection.findFirstOrThrow({ where: { workspaceId: pro.ws, externalId: '102' } });
      mockFb([{ id: '101', name: 'Rina Codes', access_token: 'page-token-101c', tasks: ['CREATE_CONTENT'] }]);
      const state = stateOf((await startIn('facebook', { connectionId: row.id }).expect(200)).body.url);
      expect((await callback(pro.a, `code=c&state=${state}`, 'facebook')).headers.location).toMatch(/oauth_error=page_missing$/);
    });

    it('a profile with no Pages gets no_pages and nothing is stored', async () => {
      mockFb([]);
      const before = await prisma.connection.count({ where: { workspaceId: pro.ws } });
      const state = stateOf((await startIn('facebook').expect(200)).body.url);
      expect((await callback(pro.a, `code=c&state=${state}`, 'facebook')).headers.location).toBe(`${appUrl}/w/${pro.ws}/connections?oauth_error=no_pages`);
      expect(await prisma.connection.count({ where: { workspaceId: pro.ws } })).toBe(before);
    });

    it('on the Free plan, Pages beyond the connection limit are skipped with a note', async () => {
      const free = await signup(app, 'FB Free', 'oauth-fb-free@oauth.test');
      mockFb([
        { id: '201', name: 'Page A', access_token: 'pa', tasks: ['CREATE_CONTENT'] },
        { id: '202', name: 'Page B', access_token: 'pb', tasks: ['CREATE_CONTENT'] },
        { id: '203', name: 'Page C', access_token: 'pc', tasks: ['CREATE_CONTENT'] },
      ]);
      const url = (await free.a.post(`/api/workspaces/${free.ws}/oauth/facebook/start`).set(H).send({}).expect(200)).body.url;
      const res = await callback(free.a, `code=c&state=${stateOf(url)}`, 'facebook');
      expect(res.headers.location).toBe(`${appUrl}/w/${free.ws}/connections?connected=facebook&oauth_note=pages_skipped`);
      expect(await prisma.connection.count({ where: { workspaceId: free.ws, platform: 'FACEBOOK' } })).toBe(2);
    });

    it('a declined pages_manage_posts leaves the Page NEEDS_ATTENTION', async () => {
      const other2 = await signup(app, 'FB Declined', 'oauth-fb-declined@oauth.test');
      mockFb([{ id: '301', name: 'Declined Page', access_token: 'pd', tasks: ['CREATE_CONTENT'] }]);
      fake.getJson.mockImplementation(async (url: string) => (url.includes('/me/permissions')
        ? { status: 200, json: { data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'pages_manage_posts', status: 'declined' }] } }
        : pagesJson([{ id: '301', name: 'Declined Page', access_token: 'pd', tasks: ['CREATE_CONTENT'] }])));
      const url = (await other2.a.post(`/api/workspaces/${other2.ws}/oauth/facebook/start`).set(H).send({}).expect(200)).body.url;
      await callback(other2.a, `code=c&state=${stateOf(url)}`, 'facebook');
      expect((await prisma.connection.findFirstOrThrow({ where: { workspaceId: other2.ws, platform: 'FACEBOOK' } })).status).toBe('NEEDS_ATTENTION');
    });

    it('Page tokens never refresh: accessToken hands them out as-is', async () => {
      const row = await prisma.connection.findFirstOrThrow({ where: { workspaceId: pro.ws, externalId: '101' } });
      fake.postForm.mockClear();
      await expect(app.get<OAuthTokens>(OAUTH_TOKENS).accessToken(pro.ws, row.id)).resolves.toMatchObject({ token: 'page-token-101b', provider: 'FACEBOOK', externalId: '101' });
      expect(fake.postForm).not.toHaveBeenCalled();
    });
  });
});

