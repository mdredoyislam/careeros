import { Injectable } from '@nestjs/common';

export interface HttpResult<T = Record<string, unknown>> { status: number; json: T }
/** HTTP Basic client authentication for token endpoints that require it (X confidential clients). */
export interface BasicAuth { id: string; secret: string }

const basicHeader = (b: BasicAuth) => `Basic ${Buffer.from(`${encodeURIComponent(b.id)}:${encodeURIComponent(b.secret)}`).toString('base64')}`;

/**
 * Every call to an OAuth provider goes through here, so e2e tests swap it with overrideProvider(OAuthHttp).
 * Never logs URLs or bodies: they carry tokens and, for Facebook's GET token endpoint, the app secret.
 */
@Injectable()
export class OAuthHttp {
  async postForm<T = Record<string, unknown>>(url: string, form: Record<string, string>, timeoutMs = 10_000, basic?: BasicAuth): Promise<HttpResult<T>> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...(basic ? { Authorization: basicHeader(basic) } : {}) },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as T };
  }

  async getJson<T = Record<string, unknown>>(url: string, accessToken: string, timeoutMs = 10_000): Promise<HttpResult<T>> {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as T };
  }

  /** GET with query parameters and no bearer token: Facebook's documented code and long-lived token exchanges. */
  async getQuery<T = Record<string, unknown>>(url: string, query: Record<string, string>, timeoutMs = 10_000): Promise<HttpResult<T>> {
    const res = await fetch(`${url}?${new URLSearchParams(query)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as T };
  }
}

export { basicHeader };
