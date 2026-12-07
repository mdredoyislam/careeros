// Board adapters. Each is pure over DiscoveryHttp; per-board failures come back as errors, not exceptions.
import { createHash } from 'node:crypto';
import { htmlToText, decodeEntities } from '../../jobs/extract';
import { assertPublicUrl, type Resolver } from '../../jobs/net-guard';
import type { DiscoveryHttp } from '../http';
import { boardsOf, lead, mapLimit, MAX_PER_BOARD, matchesKeywords, runBoards, safeUrl, snippet, toDate, TOKEN_RE, type BoardAdapter, type SourceRun } from './common';
import { parseFeed } from './feed';
import type { RawLead, SearchQuery } from './types';

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => (x && typeof x === 'object' ? (x as Obj) : {});
const str = (x: unknown) => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '');
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const nonNull = <T>(x: T | null): x is T => x != null;

/** fetch() from the SourceAdapter contract: leads, or throw when every target failed. */
abstract class Base implements BoardAdapter {
  abstract readonly source: BoardAdapter['source'];
  abstract run(q: SearchQuery): Promise<SourceRun>;
  async fetch(q: SearchQuery): Promise<RawLead[]> {
    const r = await this.run(q);
    if (!r.leads.length && r.errors.length) throw new Error(r.errors.map((e) => `${e.board}: ${e.message}`).join('; '));
    return r.leads;
  }
}

export class RemotiveAdapter extends Base {
  readonly source = 'REMOTIVE' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    // One request: Remotive asks clients to keep request rates low, so no per-keyword fan-out.
    const url = `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q.keywords.join(' '))}&limit=${MAX_PER_BOARD}`;
    return runBoards(['remotive'], (t) => t, async () => arr(obj(await this.http.getJson(url)).jobs).map((raw) => {
      const j = obj(raw);
      return lead(this.source, {
        externalId: str(j.id), url: safeUrl(j.url), title: str(j.title), company: str(j.company_name),
        location: str(j.candidate_required_location) || null, remote: true, snippet: htmlToText(str(j.description)), postedAt: toDate(j.publication_date),
      });
    }).filter(nonNull));
  }
}

export class ArbeitnowAdapter extends Base {
  readonly source = 'ARBEITNOW' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    // The board has no search parameter: filter here, before the per-board cap, so matches aren't cut off.
    return runBoards(['arbeitnow'], (t) => t, async () => arr(obj(await this.http.getJson('https://www.arbeitnow.com/api/job-board-api')).data).map((raw) => {
      const j = obj(raw);
      const created = typeof j.created_at === 'number' ? j.created_at * 1000 : j.created_at; // unix seconds
      return lead(this.source, {
        externalId: str(j.slug), url: safeUrl(j.url), title: str(j.title), company: str(j.company_name),
        location: str(j.location) || null, remote: j.remote === true, snippet: htmlToText(str(j.description)), postedAt: toDate(created),
      });
    }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords)));
  }
}

export class GreenhouseAdapter extends Base {
  readonly source = 'GREENHOUSE' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    return runBoards(boardsOf(q.boards, 'greenhouse'), (t) => `greenhouse:${t}`, async (token) => {
      if (!TOKEN_RE.test(token)) throw new Error('Invalid Greenhouse board token');
      const body = obj(await this.http.getJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`));
      return arr(body.jobs).map((raw) => {
        const j = obj(raw);
        const location = str(obj(j.location).name) || null;
        return lead(this.source, {
          // Job ids are global in Greenhouse, but the token keeps ids readable and collision-proof.
          externalId: `${token}:${str(j.id)}`, url: safeUrl(j.absolute_url), title: str(j.title), company: str(j.company_name) || token,
          location, remote: /\bremote\b/i.test(location ?? ''),
          // Greenhouse entity-escapes its HTML content: decode once to get HTML, then strip it.
          snippet: htmlToText(decodeEntities(str(j.content))), postedAt: toDate(j.first_published ?? j.updated_at),
        });
      }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords));
    });
  }
}

export class LeverAdapter extends Base {
  readonly source = 'LEVER' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    return runBoards(boardsOf(q.boards, 'lever'), (t) => `lever:${t}`, async (slug) => {
      if (!TOKEN_RE.test(slug)) throw new Error('Invalid Lever company slug');
      return arr(await this.http.getJson(`https://api.lever.co/v0/postings/${slug}?mode=json`)).map((raw) => {
        const j = obj(raw);
        const cat = obj(j.categories);
        const location = str(cat.location) || null;
        return lead(this.source, {
          externalId: `${slug}:${str(j.id)}`, url: safeUrl(j.hostedUrl), title: str(j.text), company: slug,
          location, remote: j.workplaceType === 'remote' || /\bremote\b/i.test(location ?? ''),
          snippet: str(j.descriptionPlain) || htmlToText(str(j.description)), postedAt: toDate(typeof j.createdAt === 'number' ? j.createdAt : null),
        });
      }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords));
    });
  }
}

export class RssAdapter extends Base {
  readonly source = 'RSS' as const;
  constructor(private http: DiscoveryHttp, private resolve?: Resolver) { super(); }

  run(q: SearchQuery) {
    return runBoards(boardsOf(q.boards, 'rss'), (t) => `rss:${t}`, async (feedUrl) => {
      // Vet before handing to the client; getText re-checks every hop and pins the socket (DNS rebinding).
      await assertPublicUrl(feedUrl, this.resolve);
      const items = parseFeed(await this.http.getText(feedUrl));
      return items.map((it) => {
        const key = it.id || it.link || it.title;
        return lead(this.source, {
          // Hash with the feed URL: guids are only unique within one feed.
          externalId: createHash('sha256').update(`${feedUrl}\n${key}`).digest('hex').slice(0, 40),
          url: safeUrl(it.link), title: it.title,
          company: it.author || 'Unknown', // feeds rarely name the employer; never guess one
          location: null, remote: /\bremote\b/i.test(it.title), snippet: it.summary, postedAt: toDate(it.published),
        });
      }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords));
    });
  }
}

export class AshbyAdapter extends Base {
  readonly source = 'ASHBY' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    return runBoards(boardsOf(q.boards, 'ashby'), (t) => `ashby:${t}`, async (slug) => {
      if (!TOKEN_RE.test(slug)) throw new Error('Invalid Ashby board name');
      const body = obj(await this.http.getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`));
      return arr(body.jobs).map((raw) => {
        const j = obj(raw);
        if (j.isListed === false) return null; // unlisted postings are link-only on the company's own board
        const location = str(j.location) || null;
        return lead(this.source, {
          externalId: `${slug}:${str(j.id)}`, url: safeUrl(j.jobUrl), title: str(j.title), company: slug,
          location, remote: j.isRemote === true || j.workplaceType === 'Remote' || /\bremote\b/i.test(location ?? ''),
          snippet: str(j.descriptionPlain) || htmlToText(str(j.descriptionHtml)), postedAt: toDate(j.publishedAt),
        });
      }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords));
    });
  }
}

export class WorkableAdapter extends Base {
  readonly source = 'WORKABLE' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    return runBoards(boardsOf(q.boards, 'workable'), (t) => `workable:${t}`, async (slug) => {
      if (!TOKEN_RE.test(slug)) throw new Error('Invalid Workable account name');
      // The documented www.workable.com/api/accounts/<slug> now 302s to this host: call it directly.
      const body = obj(await this.http.getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}?details=true`));
      const company = str(body.name) || slug;
      return arr(body.jobs).map((raw) => {
        const j = obj(raw);
        const location = [str(j.city), str(j.state), str(j.country)].filter(Boolean).join(', ') || null;
        return lead(this.source, {
          externalId: `${slug}:${str(j.shortcode)}`, url: safeUrl(j.url || j.shortlink), title: str(j.title), company,
          location, remote: j.telecommuting === true || /\bremote\b/i.test(location ?? ''),
          snippet: htmlToText(str(j.description)), postedAt: toDate(j.published_on || j.created_at),
        });
      }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords));
    });
  }
}

export class JobicyAdapter extends Base {
  readonly source = 'JOBICY' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    // One request; `tag` treats commas as OR, words within a keyword as AND. Each alternative needs >= 2 chars.
    const tags = q.keywords.map((k) => k.trim().replace(/,/g, ' ')).filter((k) => k.length >= 2);
    const params = new URLSearchParams({ count: String(MAX_PER_BOARD), ...(tags.length ? { tag: tags.join(',').slice(0, 140) } : {}) });
    return runBoards(['jobicy'], (t) => t, async () => arr(obj(await this.http.getJson(`https://jobicy.com/api/jobs?${params}`)).jobs).map((raw) => {
      const j = obj(raw);
      const geo = str(j.jobGeo).replace(/\s+/g, ' ');
      return lead(this.source, {
        // Public access terms: keep Jobicy's own job URL as the link (that is the attribution).
        externalId: str(j.id), url: safeUrl(j.url), title: decodeEntities(str(j.jobTitle)), company: decodeEntities(str(j.companyName)),
        location: geo || null, remote: true, snippet: htmlToText(str(j.jobDescription)) || str(j.jobExcerpt), postedAt: toDate(j.pubDate),
      });
    }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords)));
  }
}

export class HimalayasAdapter extends Base {
  readonly source = 'HIMALAYAS' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    // Search endpoint, first page only (20 jobs); Himalayas caches answers for an hour, so more pages would add load, not freshness.
    const url = `https://himalayas.app/jobs/api/search?${new URLSearchParams({ q: q.keywords.join(' '), sort: 'recent' })}`;
    return runBoards(['himalayas'], (t) => t, async () => arr(obj(await this.http.getJson(url)).jobs).map((raw) => {
      const j = obj(raw);
      const where = arr(j.locationRestrictions).map(str).filter(Boolean);
      return lead(this.source, {
        // Their terms: every apply link must be the applicationLink on Himalayas.
        externalId: str(j.guid) || str(j.applicationLink), url: safeUrl(j.applicationLink), title: str(j.title), company: str(j.companyName),
        location: where.length ? where.join(', ') : 'Worldwide', remote: true,
        snippet: htmlToText(str(j.description)) || str(j.excerpt), postedAt: toDate(typeof j.pubDate === 'number' ? j.pubDate * 1000 : null),
      });
    }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords)));
  }
}

const REMOTEOK_JOB = /^https:\/\/(?:www\.)?remoteok\.com\//i;

export class RemoteOkAdapter extends Base {
  readonly source = 'REMOTEOK' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    return runBoards(['remoteok'], (t) => t, async () => arr(await this.http.getJson('https://remoteok.com/api')).slice(1).map((raw) => {
      // Element 0 is their legal notice. ToS: link back to the job on Remote OK, so off-site urls fall back to it.
      const j = obj(raw);
      const own = [j.url, j.apply_url].map(safeUrl).find((u) => u && REMOTEOK_JOB.test(u));
      const slug = str(j.slug);
      const url = own ?? (/^[a-z0-9-]{1,200}$/i.test(slug) ? `https://remoteok.com/remote-jobs/${slug}` : null);
      return lead(this.source, {
        externalId: str(j.id), url, title: decodeEntities(str(j.position)), company: decodeEntities(str(j.company)),
        location: str(j.location) || null, remote: true, snippet: htmlToText(str(j.description)),
        postedAt: toDate(typeof j.epoch === 'number' ? j.epoch * 1000 : j.date),
      });
    }).filter(nonNull).filter((l) => matchesKeywords(l, q.keywords)));
  }
}

// ---- bdjobs.com ----

export const BDJOBS_SEARCH = 'https://api.bdjobs.com/jobs/api/v1/JobSearch/GetJobSearch';
export const BDJOBS_DETAIL = 'https://api.bdjobs.com/jobs/api/v1/JobSubsystem/jobDetails';
export const BDJOBS_JOB = 'https://bdjobs.com/h/details/';
/** Details are one request per job, so only the best few are opened; the rest keep the search snippet. */
export const BDJOBS_DETAILS = 12;
const BDJOBS_ID = /^\d{1,12}$/;
const EMAIL_IN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** The first email address in bdjobs' "Send your CV to …" text, lower-cased; null when the job only takes online applications. */
export function applyEmailFrom(html: string): string | null {
  const m = htmlToText(html).match(EMAIL_IN);
  return m ? m[0].toLowerCase().replace(/\.$/, '').slice(0, 254) : null;
}

export class BdjobsAdapter extends Base {
  readonly source = 'BDJOBS' as const;
  constructor(private http: DiscoveryHttp) { super(); }

  run(q: SearchQuery) {
    // The public search the bdjobs.com site itself calls (no login). `keyword` is one phrase, so each keyword is its own query.
    const words = [...new Set(q.keywords.map((k) => k.trim()).filter(Boolean))].slice(0, 5);
    return runBoards(words, (w) => `bdjobs:${w}`, async (word) => {
      const body = obj(await this.http.getJson(`${BDJOBS_SEARCH}?${new URLSearchParams({ keyword: word, pg: '1' })}`));
      return arr(body.data).map((raw) => {
        const j = obj(raw);
        const id = str(j.Jobid);
        if (!BDJOBS_ID.test(id)) return null;
        const location = str(j.location) || null;
        return lead(this.source, {
          externalId: id, url: `${BDJOBS_JOB}${id}`, title: decodeEntities(str(j.jobTitle)), company: decodeEntities(str(j.companyName)),
          location, remote: str(j.WorkPlace) === 'Home' || /\bremote\b/i.test(`${str(j.jobTitle)} ${location ?? ''}`),
          snippet: [htmlToText(str(j.jobContext)), str(j.experience), htmlToText(str(j.jobDescription))].filter(Boolean).join('\n'),
          postedAt: toDate(j.publishDate),
        });
      }).filter(nonNull);
    }).then(async (r) => {
      // The same job comes back for several keywords: keep one, then open the details of the first few.
      const seen = new Set<string>();
      const leads = r.leads.filter((l) => !seen.has(l.externalId) && seen.add(l.externalId)).slice(0, MAX_PER_BOARD);
      await mapLimit(leads.slice(0, BDJOBS_DETAILS), 3, async (l) => {
        try { Object.assign(l, await this.details(l)); } catch { /* keep the search snippet */ }
      });
      return { leads, errors: r.errors };
    });
  }

  /** Description, skills and the apply email from the job page's own API. */
  private async details(l: RawLead): Promise<Partial<RawLead>> {
    const d = obj(arr(obj(await this.http.getJson(`${BDJOBS_DETAIL}?${new URLSearchParams({ jobId: l.externalId })}`)).data)[0]);
    if (str(d.JobFound) !== 'True') return {};
    const parts = [
      htmlToText(str(d.JobDescription)),
      str(d.SkillsRequired) && `Skills: ${str(d.SkillsRequired)}`,
      htmlToText(str(d.experience)) && `Experience: ${htmlToText(str(d.experience))}`,
      htmlToText(str(d.AdditionJobRequirements)),
      str(d.JobSalaryRangeText) && `Salary: ${str(d.JobSalaryRangeText)}`,
    ].filter(Boolean);
    const email = applyEmailFrom(str(d.ApplyEmail));
    return { snippet: snippet(parts.join('\n').trim() || l.snippet), location: str(d.JobLocation) || l.location, ...(email ? { applyEmail: email } : {}) };
  }
}
