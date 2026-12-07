import { buildAuthUrl, expiryFrom, grantedPermissions, isProvider, landing, parseScopes, pkceChallenge, PROVIDER, slugFor, slugForPlatform, usablePages } from './providers';

describe('oauth providers', () => {
  it('allowlists provider slugs', () => {
    expect(isProvider('google')).toBe(true);
    expect(isProvider('linkedin')).toBe(true);
    expect(isProvider('x')).toBe(true);
    expect(isProvider('facebook')).toBe(true);
    expect(isProvider('GOOGLE')).toBe(false);
    expect(isProvider('__proto__')).toBe(false);
  });

  it('builds a Google URL with PKCE S256, offline access and the fixed redirect', () => {
    const u = new URL(buildAuthUrl('google', 'cid', 'https://app.test', 'st', 'verifier'));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('redirect_uri')).toBe('https://app.test/api/oauth/google/callback');
    expect(u.searchParams.get('code_challenge')).toBe(pkceChallenge('verifier'));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.readonly');
    expect(u.toString()).not.toContain('verifier');
  });

  it('asks LinkedIn for posting scope', () => {
    const u = new URL(buildAuthUrl('linkedin', 'cid', 'https://app.test', 'st', 'v'));
    expect(u.searchParams.get('scope')).toBe('openid profile email w_member_social');
  });

  it('matches the RFC 7636 example challenge', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('parses space or comma separated scopes', () => {
    expect(parseScopes('openid email', [])).toEqual(['openid', 'email']);
    expect(parseScopes('openid,profile', [])).toEqual(['openid', 'profile']);
    expect(parseScopes(undefined, ['x'])).toEqual(['x']);
  });

  it('lands only under APP_URL and encodes the workspace id', () => {
    expect(landing('https://app.test', 'w1', { connected: 'google' })).toBe('https://app.test/w/w1/connections?connected=google');
    expect(landing('https://app.test', '//evil.com', { error: 'x' })).toBe('https://app.test/w/%2F%2Fevil.com/connections?oauth_error=x');
    expect(landing('https://app.test', null, { error: 'session' })).toBe('https://app.test/dashboard?oauth_error=session');
  });

  it('computes expiry from expires_in', () => {
    expect(expiryFrom({ expires_in: 3600 }, 0)!.getTime()).toBe(3_600_000);
    expect(expiryFrom({}, 0)).toBeNull();
  });

  it('builds an X URL with PKCE S256 and the posting + offline scopes', () => {
    const u = new URL(buildAuthUrl('x', 'cid', 'https://app.test', 'st', 'verifier'));
    expect(u.origin + u.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(u.searchParams.get('scope')).toBe('tweet.read tweet.write users.read offline.access');
    expect(u.searchParams.get('code_challenge')).toBe(pkceChallenge('verifier'));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('https://app.test/api/oauth/x/callback');
    expect(PROVIDER.x.clientAuth).toBe('basic');
  });

  it('builds a versioned Facebook dialog URL with Page scopes and no PKCE', () => {
    const u = new URL(buildAuthUrl('facebook', 'appid', 'https://app.test', 'st', 'verifier'));
    expect(u.origin + u.pathname).toMatch(/^https:\/\/www\.facebook\.com\/v\d+\.0\/dialog\/oauth$/);
    expect(u.searchParams.get('scope')).toBe('pages_show_list,pages_manage_posts,pages_read_engagement');
    expect(u.searchParams.get('state')).toBe('st');
    expect(u.searchParams.has('code_challenge')).toBe(false);
    expect(PROVIDER.facebook.tokenUrl).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.0\/oauth\/access_token$/);
  });

  it('maps platforms and enum names both ways', () => {
    expect(slugForPlatform('X')).toBe('x');
    expect(slugForPlatform('FACEBOOK')).toBe('facebook');
    expect(slugForPlatform('GMAIL')).toBe('google');
    expect(slugForPlatform('UPWORK')).toBeNull();
    expect(slugFor('FACEBOOK')).toBe('facebook');
  });

  it('keeps only Pages that can be posted to', () => {
    const pages = usablePages([
      { id: '101', name: 'Rina Codes', access_token: 'pt1', tasks: ['CREATE_CONTENT', 'MANAGE'] },
      { id: '102', name: 'Analyst only', access_token: 'pt2', tasks: ['ANALYZE'] },
      { id: '103', name: 'No tasks field', access_token: 'pt3' },
      { id: '../evil', name: 'Bad id', access_token: 'pt4' },
      { id: '104', name: 'No token', access_token: '' },
      null,
    ]);
    expect(pages.map((p) => p.id)).toEqual(['101', '103']);
    expect(usablePages('nope')).toEqual([]);
  });

  it('reads granted Facebook permissions', () => {
    expect(grantedPermissions([{ permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_show_list', status: 'declined' }])).toEqual(['pages_manage_posts']);
    expect(grantedPermissions(undefined)).toEqual([]);
  });

  it('adds a fixed note code on a partial connect', () => {
    expect(landing('https://app.test', 'w1', { connected: 'facebook', note: 'pages_skipped' })).toBe('https://app.test/w/w1/connections?connected=facebook&oauth_note=pages_skipped');
  });
});
