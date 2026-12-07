// Where a due post goes. By default nothing is posted: the post goes READY and a human publishes it by hand.
// LinkedIn, X and Facebook Pages can publish through their APIs, and only for posts an approver opted into autoPublish.
import { Inject, Injectable } from '@nestjs/common';
import { FB_GRAPH_URL } from '../oauth/providers';
import { OAUTH_TOKENS, type OAuthAccess, type OAuthTokens } from '../oauth/tokens.contract';
import { compose, PLATFORM_RULES, type Platform } from './platform';

export interface PublishablePost { id: string; workspaceId: string; platform: string; body: string; hashtags: string[]; connectionId?: string | null }
export interface Publisher {
  prepare(post: PublishablePost): Promise<void>;
  /** Posts it on the network. Throws PublishError; `ambiguous` = the request may have reached the network. */
  publish(post: PublishablePost): Promise<{ externalUrl: string | null }>;
}

export const PUBLISHER = Symbol('PUBLISHER');
export const PUBLISHER_HTTP = Symbol('PUBLISHER_HTTP');

export interface HttpResponse { status: number; headers: { get(name: string): string | null }; text(): Promise<string> }
export interface PublisherHttp { post(url: string, init: { headers: Record<string, string>; body: string; timeoutMs: number }): Promise<HttpResponse> }

/** A failed publish. `ambiguous` means it may have gone out, so nobody must retry blindly. */
export class PublishError extends Error {
  constructor(message: string, public ambiguous = false) {
    super(message);
  }
}

export const fetchHttp: PublisherHttp = {
  async post(url, init) {
    return fetch(url, { method: 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(init.timeoutMs), redirect: 'error' });
  },
};

export const UGC_URL = 'https://api.linkedin.com/v2/ugcPosts';

export function linkedInPayload(personId: string, body: string, hashtags: string[]) {
  return {
    author: `urn:li:person:${personId}`,
    lifecycleState: 'PUBLISHED',
    specificContent: {
      'com.linkedin.ugc.ShareContent': { shareCommentary: { text: compose(body, hashtags) }, shareMediaCategory: 'NONE' },
    },
    visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
  };
}

/** x-restli-id is the share URN (urn:li:share:… or urn:li:ugcPost:…). */
export const linkedInPostUrl = (id: string | null) => (id ? `https://www.linkedin.com/feed/update/${id}` : null);

/** Labels for messages; platforms outside PLATFORM_RULES fall back to their enum name. */
const label = (platform: string) => PLATFORM_RULES[platform as Platform]?.label ?? platform;

/** Token errors happen before anything is sent, so they are never ambiguous. */
async function tokenFor(tokens: OAuthTokens, post: PublishablePost): Promise<OAuthAccess> {
  if (!post.connectionId) throw new PublishError(`No ${label(post.platform)} account chosen`);
  try {
    return await tokens.accessToken(post.workspaceId, post.connectionId);
  } catch (e) {
    throw new PublishError(`${label(post.platform)} account unavailable (${(e as Error).message.slice(0, 100)})`);
  }
}

/** Sends once. A thrown request (timeout, dropped connection) may have reached the network, so it is ambiguous. */
async function send(http: PublisherHttp, platform: string, url: string, init: Parameters<PublisherHttp['post']>[1]): Promise<HttpResponse> {
  try {
    return await http.post(url, init);
  } catch (e) {
    throw new PublishError(`No response from ${label(platform)} (${(e as Error).name})`, true);
  }
}

/** 5xx can mean "created, then failed to answer"; 4xx means it was refused. */
async function refused(platform: string, res: HttpResponse, text?: string): Promise<never> {
  const detail = (text ?? (await res.text().catch(() => ''))).replace(/\s+/g, ' ').slice(0, 120);
  throw new PublishError(`${label(platform)} answered ${res.status}${detail ? `: ${detail}` : ''}`, res.status >= 500);
}

const jsonOf = (text: string): Record<string, unknown> => { try { const j = JSON.parse(text); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };

@Injectable()
export class LinkedInPublisher implements Publisher {
  constructor(@Inject(OAUTH_TOKENS) private tokens: OAuthTokens, @Inject(PUBLISHER_HTTP) private http: PublisherHttp) {}

  async prepare(): Promise<void> {}

  async publish(post: PublishablePost): Promise<{ externalUrl: string | null }> {
    if (post.platform !== 'LINKEDIN') throw new PublishError(`${post.platform} posts are published by hand`);
    const access = await tokenFor(this.tokens, post);
    if (!access.externalId) throw new PublishError('LinkedIn account has no member id; reconnect it');
    const res = await send(this.http, post.platform, UGC_URL, {
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' },
      body: JSON.stringify(linkedInPayload(access.externalId, post.body, post.hashtags)),
      timeoutMs: 15_000,
    });
    if (res.status === 201 || res.status === 200) return { externalUrl: linkedInPostUrl(res.headers.get('x-restli-id')) };
    return refused(post.platform, res);
  }
}

// https://docs.x.com/x-api/posts/create-post
export const X_TWEETS_URL = 'https://api.x.com/2/tweets';
export const xPostUrl = (id: unknown) => (typeof id === 'string' && /^\d{1,25}$/.test(id) ? `https://x.com/i/web/status/${id}` : null);

@Injectable()
export class XPublisher implements Publisher {
  constructor(@Inject(OAUTH_TOKENS) private tokens: OAuthTokens, @Inject(PUBLISHER_HTTP) private http: PublisherHttp) {}

  async prepare(): Promise<void> {}

  async publish(post: PublishablePost): Promise<{ externalUrl: string | null }> {
    if (post.platform !== 'X') throw new PublishError(`${post.platform} posts are not sent through X`);
    const access = await tokenFor(this.tokens, post);
    const res = await send(this.http, post.platform, X_TWEETS_URL, {
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: compose(post.body, post.hashtags) }),
      timeoutMs: 15_000,
    });
    const text = await res.text().catch(() => '');
    if (res.status === 201 || res.status === 200) {
      const data = jsonOf(text).data as { id?: unknown } | undefined;
      return { externalUrl: xPostUrl(data?.id) };
    }
    // The grant was revoked at X: nothing was posted, and only a fresh sign-in helps.
    if (res.status === 401) await this.tokens.invalidate?.(post.workspaceId, post.connectionId!).catch(() => undefined);
    return refused(post.platform, res, text);
  }
}

// https://developers.facebook.com/documentation/pages-api/posts
export const fbFeedUrl = (pageId: string) => `${FB_GRAPH_URL}/${encodeURIComponent(pageId)}/feed`;
/** Page post ids look like {pageId}_{postId}. */
export const fbPostUrl = (id: unknown) => (typeof id === 'string' && /^\d{1,30}(_\d{1,30})?$/.test(id) ? `https://www.facebook.com/${id}` : null);

@Injectable()
export class FacebookPublisher implements Publisher {
  constructor(@Inject(OAUTH_TOKENS) private tokens: OAuthTokens, @Inject(PUBLISHER_HTTP) private http: PublisherHttp) {}

  async prepare(): Promise<void> {}

  async publish(post: PublishablePost): Promise<{ externalUrl: string | null }> {
    if (post.platform !== 'FACEBOOK') throw new PublishError(`${post.platform} posts are not sent through Facebook`);
    const access = await tokenFor(this.tokens, post);
    if (!access.externalId || !/^\d{1,30}$/.test(access.externalId)) throw new PublishError('Facebook connection has no Page id; reconnect it');
    // The Page token goes in the header so it never sits in a URL.
    const res = await send(this.http, post.platform, fbFeedUrl(access.externalId), {
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: compose(post.body, post.hashtags) }),
      timeoutMs: 15_000,
    });
    const text = await res.text().catch(() => '');
    if (res.status === 200 || res.status === 201) return { externalUrl: fbPostUrl(jsonOf(text).id) };
    // Graph error 190 = the Page token expired or was invalidated (password change, removed role, app removed).
    const err = jsonOf(text).error as { code?: unknown } | undefined;
    if (res.status === 401 || err?.code === 190) await this.tokens.invalidate?.(post.workspaceId, post.connectionId!).catch(() => undefined);
    return refused(post.platform, res, text);
  }
}

/** The PUBLISHER: routes each post to its platform's publisher. */
@Injectable()
export class PublisherDispatcher implements Publisher {
  private by: Partial<Record<string, Publisher>>;
  constructor(linkedIn: LinkedInPublisher, x: XPublisher, facebook: FacebookPublisher) {
    this.by = { LINKEDIN: linkedIn, X: x, FACEBOOK: facebook };
  }

  async prepare(post: PublishablePost): Promise<void> {
    await this.by[post.platform]?.prepare(post);
  }

  publish(post: PublishablePost): Promise<{ externalUrl: string | null }> {
    const p = this.by[post.platform];
    if (!p) return Promise.reject(new PublishError(`${label(post.platform)} posts are published by hand`));
    return p.publish(post);
  }
}
