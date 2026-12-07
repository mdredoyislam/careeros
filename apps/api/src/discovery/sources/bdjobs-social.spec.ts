import { HttpStatusError, type DiscoveryHttp } from '../http';
import { bdjobsDetail, bdjobsSearch } from '../fixtures';
import { applyEmailFrom, BDJOBS_DETAIL, BDJOBS_SEARCH, BdjobsAdapter } from './adapters';
import { matchesKeywords } from './common';
import { parseTitle, SocialSearchAdapter, toLead } from './social';
import type { SearchQuery } from './types';

const q = (over: Partial<SearchQuery> = {}): SearchQuery => ({ keywords: ['react'], location: null, remoteOnly: false, boards: [], ...over });

function fakeHttp(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const http = {
    getJson: jest.fn(async (url: string) => {
      calls.push(url);
      if (!(url in routes)) throw new HttpStatusError(404);
      return routes[url];
    }),
    getText: jest.fn(),
  };
  return { http: http as unknown as DiscoveryHttp, calls };
}

describe('BdjobsAdapter', () => {
  const search = `${BDJOBS_SEARCH}?keyword=react&pg=1`;
  it('maps the public search, opens details and finds the apply email', async () => {
    const { http, calls } = fakeHttp({ [search]: bdjobsSearch, [`${BDJOBS_DETAIL}?jobId=1562428`]: bdjobsDetail });
    const r = await new BdjobsAdapter(http).run(q());
    expect(r.errors).toEqual([]);
    expect(r.leads.map((l) => l.externalId)).toEqual(['1562428', '1564000']); // bad id and blank title dropped
    const [a, b] = r.leads;
    expect(a).toMatchObject({
      source: 'BDJOBS', url: 'https://bdjobs.com/h/details/1562428', title: 'Frontend Engineer, Next.js / React', company: 'Yemico INC',
      location: 'Anywhere in Bangladesh', remote: false, applyEmail: 'jobs@yemico.test',
    });
    expect(a.snippet).toContain('Build our Next.js storefront.');
    expect(a.snippet).toContain('Skills: Next.js, React.js, TypeScript');
    expect(a.snippet).not.toMatch(/<|&amp;/);
    expect(b).toMatchObject({ remote: true, snippet: 'React & TypeScript' }); // WorkPlace "Home"
    expect(b.applyEmail).toBeUndefined(); // its details failed: search snippet kept
    expect(calls).toContain(`${BDJOBS_DETAIL}?jobId=1564000`);
  });

  it('one query per keyword, deduped across keywords', async () => {
    const { http, calls } = fakeHttp({ [search]: bdjobsSearch, [`${BDJOBS_SEARCH}?keyword=next.js&pg=1`]: bdjobsSearch });
    const r = await new BdjobsAdapter(http).run(q({ keywords: ['react', 'next.js', 'react'] }));
    expect(calls.filter((c) => c.startsWith(BDJOBS_SEARCH))).toHaveLength(2);
    expect(r.leads).toHaveLength(2);
  });

  it('reports a failing search per keyword', async () => {
    const { http } = fakeHttp({});
    expect((await new BdjobsAdapter(http).run(q())).errors).toEqual([{ board: 'bdjobs:react', message: 'The source answered 404' }]);
  });

  it('applyEmailFrom reads the first address, or null', () => {
    expect(applyEmailFrom('Send your CV to <b>HR@Acme.test.</b> or apply online')).toBe('hr@acme.test');
    expect(applyEmailFrom('Apply online through My Bdjobs')).toBeNull();
  });
});

describe('LinkedIn / Facebook / X through web search', () => {
  it('keeps only single job posts, drops tracking and profiles', () => {
    const li = toLead('LINKEDIN', { title: 'React Developer এ — Asionix Dhaka, Dhaka, Bangladesh | LinkedIn', url: 'https://bd.linkedin.com/jobs/view/react-developer-at-asionix-4294230769?trk=x', snippet: 'Hybrid role in Dhaka' });
    expect(li).toMatchObject({ source: 'LINKEDIN', title: 'React Developer', company: 'Asionix Dhaka, Dhaka, Bangladesh', url: 'https://bd.linkedin.com/jobs/view/react-developer-at-asionix-4294230769' });
    expect(toLead('LINKEDIN', { title: 'x', url: 'https://www.linkedin.com/company/acme', snippet: 'hiring' })).toBeNull();
    expect(toLead('LINKEDIN', { title: 'x', url: 'http:///go/v1/abc', snippet: 'hiring' })).toBeNull();

    const fb = toLead('FACEBOOK', { title: 'React Frontend Developer job in Gulshan', url: 'https://www.facebook.com/groups/CSEJobBangladesh/posts/1982392835724105/', snippet: "We're Hiring: Frontend Developer (React)" });
    expect(fb).toMatchObject({ source: 'FACEBOOK', company: 'Unknown', url: 'https://www.facebook.com/groups/CSEJobBangladesh/posts/1982392835724105/' });
    expect(toLead('FACEBOOK', { title: 'MERN Bangladesh', url: 'https://www.facebook.com/groups/mernbangladesh/', snippet: 'hiring' })).toBeNull(); // a group, not a post
    expect(toLead('FACEBOOK', { title: 'My holiday', url: 'https://www.facebook.com/someone/posts/12345678', snippet: 'beach pics' })).toBeNull(); // not a job

    const x = toLead('X', { title: 'ToHire.NG on X: "We\'re Hiring FRONTEND DEVELOPER (REACT) ..."', url: 'https://x.com/tohire_ng/status/2120461845446201477', snippet: 'Remote (Nigeria)' });
    expect(x).toMatchObject({ source: 'X', company: 'ToHire.NG', remote: true });
    expect(toLead('X', { title: 'React Jobs', url: 'https://x.com/reactjobsdev', snippet: 'hiring' })).toBeNull();
  });

  it('parses "<Company> hiring <Title> in <Place>"', () => {
    expect(parseTitle('LINKEDIN', 'Bdjobs.com hiring Frontend React Developer in Dhaka | LinkedIn')).toEqual({ title: 'Frontend React Developer', company: 'Bdjobs.com', location: 'Dhaka' });
  });

  it('builds a site-scoped query per keyword with the location, dedupes, and needs web search', async () => {
    const queries: string[] = [];
    const hit = { title: 'React Developer - Pathao - Dhaka | LinkedIn', url: 'https://bd.linkedin.com/jobs/view/react-developer-at-pathao-4000000001', snippet: 'React role' };
    const a = new SocialSearchAdapter('LINKEDIN', async (_c, query) => { queries.push(query); return [hit, hit]; }, () => ({ kind: 'searxng', url: 'http://s/search', key: '' }));
    const r = await a.run(q({ keywords: ['react', 'React'], location: 'Dhaka' }));
    expect(queries).toEqual(['site:linkedin.com/jobs/view "react" Dhaka', 'site:linkedin.com/jobs/view "React" Dhaka']);
    expect(r.leads).toHaveLength(1);
    const off = await new SocialSearchAdapter('X', async () => [], () => null).run(q());
    expect(off.errors[0].message).toMatch(/Web search is not set up/);
    await expect(new SocialSearchAdapter('X', async () => [], () => null).fetch(q())).rejects.toThrow(/not set up/);
  });
});

describe('matchesKeywords', () => {
  const l = (title: string, snippet = '') => ({ title, snippet });
  it('matches a multi-word keyword when every word appears, in any order', () => {
    expect(matchesKeywords(l('Web Designer & Developer (WordPress Specialist)'), ['WordPress Developer'])).toBe(true);
    expect(matchesKeywords(l('Website Developer', 'Builds sites on WordPress'), ['wordpress developer'])).toBe(true);
    expect(matchesKeywords(l('Odoo Developer'), ['WordPress Developer'])).toBe(false);
    expect(matchesKeywords(l('React Engineer'), ['  ', 'react'])).toBe(true);
    expect(matchesKeywords(l('React Engineer'), ['  '])).toBe(false);
  });
});
