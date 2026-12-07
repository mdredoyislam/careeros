// Helpers every board adapter shares: caps, concurrency, URL hygiene and error wording.
import type { DiscoverySource } from '@prisma/client';
import { FetchPageError, UnsafeUrlError } from '../../jobs/fetch-page';
import { HttpStatusError } from '../http';
import type { RawLead, SearchQuery, SourceAdapter, SourceContext } from './types';

export const MAX_PER_BOARD = 50;
export const MAX_SNIPPET = 4000;
export const CONCURRENCY = 3;
/** Board tokens and slugs go into URL paths: anything outside this set is refused before a request is built. */
export const TOKEN_RE = /^[a-z0-9-]{1,64}$/i;

export interface BoardError { board: string; message: string }
export interface SourceRun { leads: RawLead[]; errors: BoardError[] }

/** Our adapters report per-board failures instead of throwing, so one dead board never hides the others. */
export interface BoardAdapter extends SourceAdapter {
  run(q: SearchQuery, ctx: SourceContext): Promise<SourceRun>;
}

export const isBoardAdapter = (a: SourceAdapter): a is BoardAdapter => typeof (a as BoardAdapter).run === 'function';

/** Runs fn over items with at most `limit` in flight; results keep input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Targets of one kind from search.boards, e.g. boardsOf(["greenhouse:acme"], "greenhouse") → ["acme"]. */
export const boardsOf = (boards: string[], prefix: string) =>
  boards.filter((b) => b.toLowerCase().startsWith(`${prefix}:`)).map((b) => b.slice(prefix.length + 1).trim()).filter(Boolean);

export const snippet = (s: string) => (s.length > MAX_SNIPPET ? s.slice(0, MAX_SNIPPET) : s);
export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** External links are rendered as hrefs: only http(s) survives, so a feed cannot plant javascript: URLs. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? clip(u.toString(), 2000) : null;
  } catch {
    return null;
  }
}

export function toDate(raw: unknown): Date | null {
  if (raw == null || raw === '') return null;
  const d = typeof raw === 'number' ? new Date(raw) : new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Builds a lead, normalising lengths; returns null when there is no title (useless to show or dedupe). */
export function lead(source: DiscoverySource, x: Omit<RawLead, 'source' | 'snippet' | 'title' | 'company'> & { title: string; company: string; snippet: string }): RawLead | null {
  const title = x.title.replace(/\s+/g, ' ').trim();
  if (!title || !x.externalId) return null;
  return {
    source, externalId: clip(x.externalId, 500), url: x.url, title: clip(title, 300), company: clip(x.company.trim() || 'Unknown', 200),
    location: x.location?.trim() ? clip(x.location.trim(), 200) : null, remote: x.remote, snippet: snippet(x.snippet.trim()), postedAt: x.postedAt,
  };
}

/** User-facing reason. Never echoes raw internal errors (they can carry hostnames or stack details). */
export function errorMessage(e: unknown): string {
  if (e instanceof UnsafeUrlError || e instanceof FetchPageError) return e.message;
  if (e instanceof HttpStatusError) return `The source ${e.message}`;
  const name = (e as Error)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return 'The source took too long to respond';
  if (e instanceof SyntaxError) return 'The source sent an unreadable response';
  if ((e as Error)?.message === 'response too large') return 'The source response was too large';
  if ((e as Error)?.message?.startsWith('Invalid ')) return (e as Error).message;
  return 'Could not reach the source';
}

/** Shared skeleton: fetch each target with bounded concurrency, collect leads and per-target errors. */
export async function runBoards(targets: string[], label: (t: string) => string, fetchOne: (t: string) => Promise<RawLead[]>): Promise<SourceRun> {
  const results = await mapLimit(targets, CONCURRENCY, async (t) => {
    try {
      return { leads: (await fetchOne(t)).slice(0, MAX_PER_BOARD) };
    } catch (e) {
      return { error: { board: label(t), message: errorMessage(e) } };
    }
  });
  return {
    leads: results.flatMap((r) => r.leads ?? []),
    errors: results.flatMap((r) => (r.error ? [r.error] : [])),
  };
}

/**
 * Case-insensitive "matches any keyword" over title and snippet. A keyword of several words matches when every word
 * appears, in any order: "WordPress developer" matches "Web Developer (WordPress Specialist)".
 */
export function matchesKeywords(l: Pick<RawLead, 'title' | 'snippet'>, keywords: string[]): boolean {
  const hay = `${l.title}\n${l.snippet}`.toLowerCase();
  return keywords.some((k) => {
    const words = k.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length > 0 && words.every((w) => hay.includes(w));
  });
}
