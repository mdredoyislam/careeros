// LinkedIn, Facebook and X jobs through the server's web search (SearXNG or Brave, see ai/web-search.ts).
// Only public pages a search engine already indexed: no login to those sites, no scraping of their pages, no cookies.
// A result is kept only when its link is one job post (a LinkedIn job page, a Facebook post, a tweet), and only the
// search snippet is stored, so the user opens the original post to read it in full and apply.
import { createHash } from 'node:crypto';
import { webSearch, webSearchConfig, type WebResult, type WebSearchConfig } from '../../ai/web-search';
import { lead, matchesKeywords, runBoards, type BoardAdapter, type SourceRun } from './common';
import type { RawLead, SearchQuery } from './types';

export type SocialSource = 'LINKEDIN' | 'FACEBOOK' | 'X';

interface Site {
  /** Query prefix that limits results to the site. */
  scope: string;
  /** Extra words so the engine prefers posts that announce a job. */
  hint: string;
  /** A single job post on the site, and the id used to dedupe it. Anything else (profiles, group home pages) is dropped. */
  post: (u: URL) => string | null;
}

const host = (u: URL, ...roots: string[]) => roots.some((r) => u.hostname === r || u.hostname.endsWith(`.${r}`));

export const SITES: Record<SocialSource, Site> = {
  LINKEDIN: {
    scope: 'site:linkedin.com/jobs/view', hint: '',
    post: (u) => (host(u, 'linkedin.com') ? u.pathname.match(/^\/jobs\/view\/(?:[\w%-]*-)?(\d{6,14})\/?$/)?.[1] ?? null : null),
  },
  FACEBOOK: {
    scope: 'site:facebook.com', hint: 'hiring',
    post: (u) => {
      if (!host(u, 'facebook.com')) return null;
      const m = u.pathname.match(/^\/(?:groups\/[\w.-]+|[\w.-]+)\/(?:posts|permalink)\/([\w-]{5,40})\/?$/);
      return m ? `${u.pathname.split('/').slice(1, 3).join('/')}/${m[1]}` : null;
    },
  },
  X: {
    scope: '(site:x.com OR site:twitter.com)', hint: 'hiring',
    post: (u) => (host(u, 'x.com', 'twitter.com') ? u.pathname.match(/^\/\w{1,15}\/status\/(\d{5,25})\/?$/)?.[1] ?? null : null),
  },
};

const HIRING = /\b(hiring|we'?re hiring|job|vacanc(?:y|ies)|position|opening|apply|recruit|career|role|intern(?:ship)?)\b/i;

/** "React Developer এ — Asionix Dhaka, Dhaka, Bangladesh | LinkedIn" → title, company, location. Company stays "Unknown" rather than guessed. */
export function parseTitle(source: SocialSource, raw: string): { title: string; company: string; location: string | null } {
  const t = raw.replace(/\s*[|·-]\s*(LinkedIn|Facebook|X)(\s+\S+)?\s*$/i, '').replace(/\s+/g, ' ').trim();
  if (source === 'LINKEDIN') {
    // "<Company> hiring <Title> in <Place>" and "<Title> [এ] — <Company> <Place>" / "<Title> - <Company> - <Place>"
    let m = t.match(/^(.{2,80}?) hiring (.{2,160}?)(?: in (.{2,100}?))?(?:,? \.\.\.)?$/i);
    if (m) return { title: m[2].trim(), company: m[1].trim(), location: m[3]?.trim() || null };
    m = t.match(/^(.{2,160}?)\s+(?:এ\s+)?[—–-]\s+(.{2,100}?)(?:\s+[—–-]\s+(.{2,100}))?$/);
    if (m) return { title: m[1].replace(/\s+এ$/, '').trim(), company: m[2].trim(), location: m[3]?.trim() || null };
  }
  // Facebook and X: the title is the post's opening words; "<Name> on X: "…"" keeps the quoted part.
  const quoted = t.match(/^(.{1,80}?) on X: ["“](.+?)["”]?(?:\s*\.\.\.)?$/);
  if (quoted) return { title: quoted[2].trim(), company: quoted[1].trim(), location: null };
  return { title: t, company: 'Unknown', location: null };
}

/** Keeps one job post per link; turns a search hit into a lead, or null when it is not a single job post. */
export function toLead(source: SocialSource, r: WebResult): RawLead | null {
  let u: URL;
  try { u = new URL(r.url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const id = SITES[source].post(u);
  if (!id) return null;
  if (source !== 'LINKEDIN' && !HIRING.test(`${r.title} ${r.snippet}`)) return null; // a post, but not about a job
  const p = parseTitle(source, r.title);
  u.search = ''; u.hash = '';
  return lead(source, {
    externalId: createHash('sha256').update(`${source}\n${id}`).digest('hex').slice(0, 40),
    url: u.toString(), title: p.title.slice(0, 200), company: p.company, location: p.location,
    remote: /\bremote\b|work from home|wfh/i.test(`${r.title} ${r.snippet}`), snippet: r.snippet, postedAt: null,
  });
}

/**
 * One adapter per site. Each keyword becomes one query (at most 3 per run), with the location added when the search has
 * one. Errors per query are reported like a board's, so one failing query never hides the rest.
 */
export class SocialSearchAdapter implements BoardAdapter {
  constructor(readonly source: SocialSource, private search: (cfg: WebSearchConfig, q: string) => Promise<WebResult[]> = (c, q) => webSearch(c, q, { limit: 10 }), private cfg = () => webSearchConfig()) {}

  async run(q: SearchQuery): Promise<SourceRun> {
    const cfg = this.cfg();
    if (!cfg) return { leads: [], errors: [{ board: this.source.toLowerCase(), message: 'Web search is not set up on this server (WEB_SEARCH_URL or BRAVE_SEARCH_API_KEY)' }] };
    const site = SITES[this.source];
    const words = [...new Set(q.keywords.map((k) => k.trim()).filter(Boolean))].slice(0, 3);
    const r = await runBoards(words, (w) => `${this.source.toLowerCase()}:${w}`, async (w) => {
      const query = [site.scope, `"${w.replace(/"/g, '')}"`, site.hint, q.location ?? '', q.remoteOnly ? 'remote' : ''].filter(Boolean).join(' ');
      return (await this.search(cfg, query)).map((x) => toLead(this.source, x)).filter((l): l is RawLead => !!l && matchesKeywords(l, [w]));
    });
    const seen = new Set<string>();
    return { leads: r.leads.filter((l) => !seen.has(l.externalId) && seen.add(l.externalId)), errors: r.errors };
  }

  async fetch(q: SearchQuery): Promise<RawLead[]> {
    const r = await this.run(q);
    if (!r.leads.length && r.errors.length) throw new Error(r.errors.map((e) => `${e.board}: ${e.message}`).join('; '));
    return r.leads;
  }
}
