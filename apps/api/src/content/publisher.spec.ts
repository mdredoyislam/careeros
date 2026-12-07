import { OAuthUnavailableError, type OAuthTokens } from '../oauth/tokens.contract';
import {
  FacebookPublisher, fbFeedUrl, fbPostUrl, LinkedInPublisher, linkedInPayload, linkedInPostUrl, PublisherDispatcher, PublishError, UGC_URL,
  X_TWEETS_URL, XPublisher, xPostUrl, type Publisher, type PublisherHttp,
} from './publisher';

const post = { id: 'p1', workspaceId: 'w1', platform: 'LINKEDIN', body: 'Shipped it', hashtags: ['career', '#aws'], connectionId: 'c1' };
const tokens: OAuthTokens = { accessToken: async () => ({ token: 'secret-token', provider: 'LINKEDIN', externalId: 'abc123', scopes: ['w_member_social'] }) };
const res = (status: number, id: string | null = null, body = '') => ({ status, headers: { get: (n: string) => (n === 'x-restli-id' ? id : null) }, text: async () => body });

describe('linkedInPayload', () => {
  it('builds a public ugcPost with body and hashtags', () => {
    expect(linkedInPayload('abc123', 'Shipped it', ['career', '#aws'])).toEqual({
      author: 'urn:li:person:abc123',
      lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text: 'Shipped it\n\n#career #aws' }, shareMediaCategory: 'NONE' } },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    });
  });
  it('turns x-restli-id into a feed URL', () => {
    expect(linkedInPostUrl('urn:li:share:7')).toBe('https://www.linkedin.com/feed/update/urn:li:share:7');
    expect(linkedInPostUrl(null)).toBeNull();
  });
});

describe('LinkedInPublisher', () => {
  it('posts with the bearer token and restli header, returning the post URL', async () => {
    const calls: Parameters<PublisherHttp['post']>[] = [];
    const http: PublisherHttp = { post: async (...a) => { calls.push(a); return res(201, 'urn:li:share:9'); } };
    await expect(new LinkedInPublisher(tokens, http).publish(post)).resolves.toEqual({ externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:9' });
    expect(calls[0][0]).toBe(UGC_URL);
    expect(calls[0][1].headers).toMatchObject({ Authorization: 'Bearer secret-token', 'X-Restli-Protocol-Version': '2.0.0' });
    expect(JSON.parse(calls[0][1].body).author).toBe('urn:li:person:abc123');
  });
  it('a refusal (4xx) is a clean failure, a 5xx or timeout is ambiguous, and the token never appears in errors', async () => {
    const fail = async (http: PublisherHttp) => new LinkedInPublisher(tokens, http).publish(post).catch((e: PublishError) => e);
    const e4 = await fail({ post: async () => res(422, null, 'duplicate') });
    expect(e4).toBeInstanceOf(PublishError);
    expect(e4).toMatchObject({ ambiguous: false, message: expect.stringMatching(/422/) });
    expect(await fail({ post: async () => res(503) })).toMatchObject({ ambiguous: true });
    const t = await fail({ post: async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); } });
    expect(t).toMatchObject({ ambiguous: true, message: expect.stringMatching(/TimeoutError/) });
    for (const e of [e4, t]) expect((e as Error).message).not.toMatch(/secret-token/);
  });
  it('fails cleanly before sending when the token is unavailable or the platform is not LinkedIn', async () => {
    const http: PublisherHttp = { post: jest.fn() };
    const noToken: OAuthTokens = { accessToken: async () => { throw new OAuthUnavailableError('revoked'); } };
    await expect(new LinkedInPublisher(noToken, http).publish(post)).rejects.toMatchObject({ ambiguous: false });
    await expect(new LinkedInPublisher(tokens, http).publish({ ...post, platform: 'X' })).rejects.toMatchObject({ ambiguous: false });
    expect(http.post).not.toHaveBeenCalled();
  });
});

const jres = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const access = (provider: 'X' | 'FACEBOOK', externalId: string): OAuthTokens => ({
  accessToken: async () => ({ token: 'secret-token', provider, externalId, scopes: [] }), invalidate: jest.fn(async () => undefined),
});

describe('XPublisher', () => {
  const xPost = { ...post, platform: 'X', body: 'Shipped https://example.com/a-very-long-link', hashtags: ['career'] };

  it('posts {text} with the bearer token and returns the status URL', async () => {
    const calls: Parameters<PublisherHttp['post']>[] = [];
    const http: PublisherHttp = { post: async (...a) => { calls.push(a); return jres(201, { data: { id: '1790000000000000001', text: 'x' } }); } };
    await expect(new XPublisher(access('X', '42'), http).publish(xPost)).resolves.toEqual({ externalUrl: 'https://x.com/i/web/status/1790000000000000001' });
    expect(calls[0][0]).toBe(X_TWEETS_URL);
    expect(calls[0][1].headers).toMatchObject({ Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0][1].body)).toEqual({ text: 'Shipped https://example.com/a-very-long-link\n\n#career' });
  });

  it('403 is a clean refusal, 5xx and timeouts are ambiguous, 401 invalidates the grant', async () => {
    const tokens = access('X', '42');
    const fail = async (http: PublisherHttp) => new XPublisher(tokens, http).publish(xPost).catch((e: PublishError) => e);
    const e403 = await fail({ post: async () => jres(403, { title: 'Forbidden', detail: 'You are not permitted to perform this action.' }) });
    expect(e403).toMatchObject({ ambiguous: false, message: expect.stringMatching(/^X answered 403/) });
    expect(await fail({ post: async () => jres(503, '') })).toMatchObject({ ambiguous: true });
    expect(await fail({ post: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); } })).toMatchObject({ ambiguous: true, message: /No response from X/ });
    expect(tokens.invalidate).not.toHaveBeenCalled();
    expect(await fail({ post: async () => jres(401, { title: 'Unauthorized' }) })).toMatchObject({ ambiguous: false });
    expect(tokens.invalidate).toHaveBeenCalledWith('w1', 'c1');
  });

  it('a 201 without a usable id still succeeds, with no link', async () => {
    await expect(new XPublisher(access('X', '42'), { post: async () => jres(201, { data: { id: '<script>' } }) }).publish(xPost)).resolves.toEqual({ externalUrl: null });
    expect(xPostUrl(undefined)).toBeNull();
  });
});

describe('FacebookPublisher', () => {
  const fbPost = { ...post, platform: 'FACEBOOK', body: 'Hello Page' };

  it('posts {message} to the Page feed with the Page token in a header, never in the URL', async () => {
    const calls: Parameters<PublisherHttp['post']>[] = [];
    const http: PublisherHttp = { post: async (...a) => { calls.push(a); return jres(200, { id: '101_202' }); } };
    await expect(new FacebookPublisher(access('FACEBOOK', '101'), http).publish(fbPost)).resolves.toEqual({ externalUrl: 'https://www.facebook.com/101_202' });
    expect(calls[0][0]).toBe(fbFeedUrl('101'));
    expect(calls[0][0]).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.0\/101\/feed$/);
    expect(calls[0][0]).not.toContain('secret-token');
    expect(calls[0][1].headers.Authorization).toBe('Bearer secret-token');
    expect(JSON.parse(calls[0][1].body)).toEqual({ message: 'Hello Page\n\n#career #aws' });
  });

  it('an expired Page token (code 190) marks the connection for reconnecting; 5xx is ambiguous', async () => {
    const tokens = access('FACEBOOK', '101');
    const e = await new FacebookPublisher(tokens, { post: async () => jres(400, { error: { message: 'Error validating access token', code: 190 } }) }).publish(fbPost).catch((x) => x);
    expect(e).toMatchObject({ ambiguous: false, message: expect.stringMatching(/^Facebook answered 400/) });
    expect(tokens.invalidate).toHaveBeenCalledWith('w1', 'c1');
    await expect(new FacebookPublisher(tokens, { post: async () => jres(500, {}) }).publish(fbPost)).rejects.toMatchObject({ ambiguous: true });
  });

  it('refuses before sending when the connection has no numeric Page id', async () => {
    const http: PublisherHttp = { post: jest.fn() };
    await expect(new FacebookPublisher(access('FACEBOOK', '../me'), http).publish(fbPost)).rejects.toMatchObject({ ambiguous: false });
    expect(http.post).not.toHaveBeenCalled();
    expect(fbPostUrl('javascript:1')).toBeNull();
  });
});

describe('PublisherDispatcher', () => {
  const stub = (name: string): Publisher => ({ prepare: jest.fn(async () => undefined), publish: jest.fn(async () => ({ externalUrl: name })) });
  it('routes by platform and refuses others before sending', async () => {
    const [li, x, fb] = [stub('li'), stub('x'), stub('fb')];
    const d = new PublisherDispatcher(li as LinkedInPublisher, x as XPublisher, fb as FacebookPublisher);
    await expect(d.publish({ ...post, platform: 'X' })).resolves.toEqual({ externalUrl: 'x' });
    await expect(d.publish({ ...post, platform: 'FACEBOOK' })).resolves.toEqual({ externalUrl: 'fb' });
    await expect(d.publish(post)).resolves.toEqual({ externalUrl: 'li' });
    await expect(d.publish({ ...post, platform: 'UPWORK' })).rejects.toMatchObject({ ambiguous: false });
  });
});
