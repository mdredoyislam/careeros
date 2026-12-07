// The only network door for discovery. Tests override this provider with fixtures, so adapters never hit the network.
import { Injectable } from '@nestjs/common';
import { fetchPage } from '../jobs/fetch-page';

export const HTTP_TIMEOUT_MS = 10_000;
// Fixed public APIs only; Arbeitnow's full board is ~2.2 MB, so 2 MiB was too tight.
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

export class HttpStatusError extends Error {
  constructor(public status: number) {
    super(`answered ${status}`);
  }
}

@Injectable()
export class DiscoveryHttp {
  /** Fixed public job APIs (Remotive, Arbeitnow, Greenhouse, Lever, Ashby, Workable, Jobicy, Himalayas, Remote OK). Never pass a user-supplied host here. */
  async getJson(url: string): Promise<unknown> {
    const res = await fetch(url, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS), headers: { Accept: 'application/json', 'User-Agent': 'CareerOS-Discovery/1.0' } });
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpStatusError(res.status);
    }
    return JSON.parse(await readCapped(res));
  }

  /** User-supplied URLs (RSS): fetchPage re-runs the SSRF guard on every hop and pins the socket to the vetted IP. */
  async getText(url: string): Promise<string> {
    return (await fetchPage(url)).html;
  }
}

async function readCapped(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    await res.body?.cancel();
    throw new Error('response too large');
  }
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error('response too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
