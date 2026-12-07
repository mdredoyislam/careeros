// Fetches a job page for import. Not global fetch: it cannot pin the socket to the address we vetted, so a
// rebinding DNS server could answer "public" to our check and "169.254.169.254" to the connection.
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { assertPublicUrl, type Resolver, UnsafeUrlError } from './net-guard';

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

export class FetchPageError extends Error {}

export interface Hop { status: number; location?: string; body?: string; contentType?: string }

export function openPinned(url: URL, address: string, family: number, deadline: number): Promise<Hop> {
  const lookup: LookupFunction = (_h, opts, cb) => {
    // Node asks for `all` on happy-eyeballs connects; answer in the shape it requested.
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address, family }]);
    else cb(null, address, family);
  };
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(url, {
      method: 'GET', lookup, timeout: Math.max(1, deadline - Date.now()),
      headers: { 'User-Agent': 'CareerOS-JobImport/1.0', Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        return resolve({ status, location: res.headers.location });
      }
      if (Number(res.headers['content-length'] ?? 0) > MAX_BYTES) {
        res.destroy();
        return reject(new FetchPageError('That page is too large to import'));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BYTES) {
          res.destroy();
          reject(new FetchPageError('That page is too large to import'));
        } else chunks.push(c);
      });
      res.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8'), contentType: String(res.headers['content-type'] ?? '') }));
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new FetchPageError('The page took too long to respond')), Math.max(1, deadline - Date.now()));
    req.on('timeout', () => req.destroy(new FetchPageError('The page took too long to respond')));
    req.on('error', (e) => reject(e instanceof FetchPageError ? e : new FetchPageError('Could not fetch that page')));
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

/** GET with redirects followed manually so every hop goes through the SSRF guard again. */
export async function fetchPage(raw: string, deps: { resolve?: Resolver; open?: typeof openPinned } = {}): Promise<{ url: string; html: string }> {
  const open = deps.open ?? openPinned;
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { url, address, family } = await assertPublicUrl(current, deps.resolve);
    const res = await open(url, address, family, deadline);
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) throw new FetchPageError('The page redirected nowhere');
      current = new URL(res.location, url).toString();
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new FetchPageError(`The page answered ${res.status}`);
    if (res.contentType && !/html|xml|text\/plain/i.test(res.contentType)) throw new FetchPageError('That link is not a web page');
    return { url: url.toString(), html: res.body ?? '' };
  }
  throw new FetchPageError('Too many redirects');
}

export { UnsafeUrlError };
