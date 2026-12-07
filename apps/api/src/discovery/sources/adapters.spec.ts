import { HttpStatusError, type DiscoveryHttp } from '../http';
import { arbeitnow, ashby, atom, greenhouse, himalayas, jobicy, lever, remoteok, remotive, rss, workable } from '../fixtures';
import {
  ArbeitnowAdapter, AshbyAdapter, GreenhouseAdapter, HimalayasAdapter, JobicyAdapter, LeverAdapter, RemoteOkAdapter, RemotiveAdapter, RssAdapter, WorkableAdapter,
} from './adapters';
import { mapLimit, MAX_PER_BOARD, MAX_SNIPPET } from './common';
import type { SearchQuery } from './types';

const q = (over: Partial<SearchQuery> = {}): SearchQuery => ({ keywords: ['react'], location: null, remoteOnly: false, boards: [], ...over });

function fakeHttp(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const http = {
    getJson: jest.fn(async (url: string) => {
      calls.push(url);
      if (!(url in routes)) throw new HttpStatusError(404);
      const r = routes[url];
      if (r instanceof Error) throw r;
      return r;
    }),
    getText: jest.fn(async (url: string) => {
      calls.push(url);
      if (!(url in routes)) throw new HttpStatusError(404);
      return routes[url] as string;
    }),
  };
  return { http: http as unknown as DiscoveryHttp, calls };
}
const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

describe('RemotiveAdapter', () => {
  it('maps jobs, strips HTML, drops untitled items and unsafe URLs', async () => {
    const { http, calls } = fakeHttp({ 'https://remotive.com/api/remote-jobs?search=react%20node&limit=50': remotive });
    const r = await new RemotiveAdapter(http).run(q({ keywords: ['react', 'node'] }));
    expect(calls).toHaveLength(1);
    expect(r.errors).toEqual([]);
    expect(r.leads).toHaveLength(2);
    expect(r.leads[0]).toEqual({
      source: 'REMOTIVE', externalId: '101', url: 'https://remotive.com/remote-jobs/software-dev/react-engineer-101', title: 'Senior React Engineer',
      company: 'Acme Remote', location: 'Worldwide', remote: true, snippet: 'We use React & TypeScript.', postedAt: new Date('2026-12-01T10:00:00'),
    });
    expect(r.leads[1].postedAt).toBeNull();
  });

  it('reports a failing API as an error entry, and fetch() throws', async () => {
    const { http } = fakeHttp({});
    const a = new RemotiveAdapter(http);
    expect(await a.run(q())).toEqual({ leads: [], errors: [{ board: 'remotive', message: 'The source answered 404' }] });
    await expect(a.fetch(q())).rejects.toThrow('remotive');
  });

  it('trims snippets and caps items', async () => {
    const jobs = Array.from({ length: 80 }, (_, i) => ({ id: i, title: `React ${i}`, company_name: 'C', url: 'https://x.test', description: 'a'.repeat(9000) }));
    const { http } = fakeHttp({ 'https://remotive.com/api/remote-jobs?search=react&limit=50': { jobs } });
    const r = await new RemotiveAdapter(http).run(q());
    expect(r.leads).toHaveLength(MAX_PER_BOARD);
    expect(r.leads[0].snippet).toHaveLength(MAX_SNIPPET);
  });
});

describe('ArbeitnowAdapter', () => {
  it('maps and filters by keyword client-side, converting unix seconds', async () => {
    const { http } = fakeHttp({ 'https://www.arbeitnow.com/api/job-board-api': arbeitnow });
    const r = await new ArbeitnowAdapter(http).run(q());
    expect(r.leads).toEqual([{
      source: 'ARBEITNOW', externalId: 'react-dev-berlin-1', url: 'https://www.arbeitnow.com/jobs/react-dev-berlin-1', title: 'React Developer',
      company: 'Berlin GmbH', location: 'Berlin', remote: false, snippet: 'React, GraphQL', postedAt: new Date(1764583200 * 1000),
    }]);
  });
});

describe('GreenhouseAdapter', () => {
  it('fetches each valid board, decodes escaped content and namespaces ids', async () => {
    const { http, calls } = fakeHttp({ 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true': greenhouse });
    const r = await new GreenhouseAdapter(http).run(q({ boards: ['greenhouse:acme', 'lever:skip', 'greenhouse:../etc', 'greenhouse:missing'] }));
    expect(calls).toEqual(['https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true', 'https://boards-api.greenhouse.io/v1/boards/missing/jobs?content=true']);
    expect(r.leads).toEqual([expect.objectContaining({ externalId: 'acme:4001', title: 'Frontend Engineer, React', company: 'Acme', location: 'Remote - US', remote: true, snippet: 'Build React apps' })]);
    expect(r.errors).toEqual([
      { board: 'greenhouse:../etc', message: 'Invalid Greenhouse board token' },
      { board: 'greenhouse:missing', message: 'The source answered 404' },
    ]);
  });

  it('runs at most 3 boards at once', async () => {
    let inFlight = 0, peak = 0;
    const http = { getJson: async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--; return { jobs: [] }; } } as unknown as DiscoveryHttp;
    await new GreenhouseAdapter(http).run(q({ boards: ['a', 'b', 'c', 'd', 'e', 'f'].map((b) => `greenhouse:${b}`) }));
    expect(peak).toBe(3);
  });
});

describe('LeverAdapter', () => {
  it('maps postings with workplace type and plain description', async () => {
    const { http } = fakeHttp({ 'https://api.lever.co/v0/postings/beta?mode=json': lever });
    const r = await new LeverAdapter(http).run(q({ boards: ['lever:beta', 'lever:bad slug!'] }));
    expect(r.leads).toEqual([{
      source: 'LEVER', externalId: 'beta:aaa-111', url: 'https://jobs.lever.co/beta/aaa-111', title: 'React Native Engineer', company: 'beta',
      location: 'Dhaka', remote: true, snippet: 'Ship React Native apps.', postedAt: new Date(1764000000000),
    }]);
    expect(r.errors).toEqual([{ board: 'lever:bad slug!', message: 'Invalid Lever company slug' }]);
  });
});

describe('RssAdapter', () => {
  it('parses RSS and Atom feeds, never inventing a company', async () => {
    const { http } = fakeHttp({ 'https://feed.test/rss': rss, 'https://atom.test/feed': atom });
    const r = await new RssAdapter(http, publicDns).run(q({ boards: ['rss:https://feed.test/rss', 'rss:https://atom.test/feed'] }));
    expect(r.errors).toEqual([]);
    expect(r.leads.map((l) => [l.title, l.company, l.url, l.remote])).toEqual([
      ['React Engineer (Remote)', 'Feedly Co', 'https://feed.test/jobs/1', true],
      ['Staff React Engineer & Lead', 'Atom Labs', 'https://atom.test/jobs/1', false],
    ]);
    expect(new Set(r.leads.map((l) => l.externalId)).size).toBe(2);
  });

  it('uses "Unknown" when the feed has no author', async () => {
    const { http } = fakeHttp({ 'https://feed.test/rss': rss });
    const r = await new RssAdapter(http, publicDns).run(q({ keywords: ['python'], boards: ['rss:https://feed.test/rss'] }));
    expect(r.leads).toEqual([expect.objectContaining({ title: 'Python Developer', company: 'Unknown' })]);
  });

  it.each(['rss:http://127.0.0.1/feed', 'rss:http://169.254.169.254/latest', 'rss:file:///etc/passwd', 'rss:http://localhost/x'])('refuses %s before any request', async (board) => {
    const { http, calls } = fakeHttp({});
    const r = await new RssAdapter(http, publicDns).run(q({ boards: [board] }));
    expect(calls).toEqual([]);
    expect(r.leads).toEqual([]);
    expect(r.errors).toEqual([{ board, message: expect.any(String) }]);
  });

  it('refuses hosts that resolve to private addresses', async () => {
    const { http, calls } = fakeHttp({});
    const r = await new RssAdapter(http, async () => [{ address: '10.0.0.5', family: 4 }]).run(q({ boards: ['rss:https://evil.test/feed'] }));
    expect(calls).toEqual([]);
    expect(r.errors[0].message).toBe('That address is not reachable from CareerOS');
  });
});

describe('AshbyAdapter', () => {
  const URL = 'https://api.ashbyhq.com/posting-api/job-board/acme';

  it('maps listed postings, skips unlisted ones and refuses bad slugs before a request', async () => {
    const { http, calls } = fakeHttp({ [URL]: ashby });
    const r = await new AshbyAdapter(http).run(q({ boards: ['ashby:acme', 'ashby:../x', 'greenhouse:acme'] }));
    expect(calls).toEqual([URL]);
    expect(r.leads).toEqual([{
      source: 'ASHBY', externalId: 'acme:7458d4e9-da2e-47bd-98cb-adfda43d42b2', url: 'https://jobs.ashbyhq.com/acme/7458d4e9-da2e-47bd-98cb-adfda43d42b2',
      title: 'Senior Frontend Engineer (React)', company: 'acme', location: 'Remote - European Union', remote: true,
      snippet: 'Build React apps with TypeScript.', postedAt: new Date('2026-11-28T14:29:08.532+00:00'),
    }]);
    expect(r.errors).toEqual([{ board: 'ashby:../x', message: 'Invalid Ashby board name' }]);
  });

  it('falls back to stripped HTML and caps per board', async () => {
    const jobs = Array.from({ length: 70 }, (_, i) => ({ id: `j${i}`, title: `React ${i}`, isListed: true, jobUrl: 'https://jobs.ashbyhq.com/acme/x', descriptionHtml: `<p>${'a'.repeat(9000)}</p>` }));
    const { http } = fakeHttp({ [URL]: { jobs } });
    const r = await new AshbyAdapter(http).run(q({ boards: ['ashby:acme'] }));
    expect(r.leads).toHaveLength(MAX_PER_BOARD);
    expect(r.leads[0].snippet).toHaveLength(MAX_SNIPPET);
  });
});

describe('WorkableAdapter', () => {
  it('maps jobs on the fixed widget host, names the company from the account', async () => {
    const url = 'https://apply.workable.com/api/v1/widget/accounts/zego?details=true';
    const { http, calls } = fakeHttp({ [url]: workable });
    const r = await new WorkableAdapter(http).run(q({ boards: ['workable:zego', 'workable:evil.com/x', 'workable:gone'] }));
    expect(calls).toEqual([url, 'https://apply.workable.com/api/v1/widget/accounts/gone?details=true']);
    expect(r.leads).toEqual([{
      source: 'WORKABLE', externalId: 'zego:C5803F4090', url: 'https://apply.workable.com/j/C5803F4090', title: 'React Native Developer', company: 'Zego',
      location: 'London, England, United Kingdom', remote: true, snippet: expect.stringContaining('Ship React Native apps.'), postedAt: new Date('2026-12-02'),
    }]);
    expect(r.leads[0].snippet).not.toContain('<');
    expect(r.errors).toEqual([
      { board: 'workable:evil.com/x', message: 'Invalid Workable account name' },
      { board: 'workable:gone', message: 'The source answered 404' },
    ]);
  });
});

describe('JobicyAdapter', () => {
  it('sends keywords as OR tags, keeps the Jobicy URL and drops unsafe links', async () => {
    const url = 'https://jobicy.com/api/jobs?count=50&tag=react%2Cnode+js';
    const { http, calls } = fakeHttp({ [url]: jobicy });
    const r = await new JobicyAdapter(http).run(q({ keywords: ['react', 'node js', 'x'] }));
    expect(calls).toEqual([url]);
    expect(r.leads).toEqual([
      { source: 'JOBICY', externalId: '167756', url: 'https://jobicy.com/jobs/167756-senior-react-engineer', title: 'Senior React Engineer', company: 'Cresta',
        location: 'Canada, USA', remote: true, snippet: 'Cresta uses React & Go.', postedAt: new Date('2026-12-06T08:41:37+00:00') },
      expect.objectContaining({ externalId: '167757', url: null, snippet: 'React', postedAt: null, location: 'Anywhere' }),
    ]);
  });
});

describe('HimalayasAdapter', () => {
  it('uses the search endpoint and the Himalayas application link', async () => {
    const url = 'https://himalayas.app/jobs/api/search?q=react&sort=recent';
    const { http } = fakeHttp({ [url]: himalayas });
    const r = await new HimalayasAdapter(http).run(q());
    expect(r.errors).toEqual([]);
    expect(r.leads).toEqual([
      { source: 'HIMALAYAS', externalId: 'https://himalayas.app/companies/marketfully/jobs/senior-react-full-stack-developer',
        url: 'https://himalayas.app/companies/marketfully/jobs/senior-react-full-stack-developer?utm_source=api', title: 'Senior React Full-stack Developer',
        company: 'Marketfully', location: 'Worldwide', remote: true, snippet: expect.stringMatching(/^Role\s+React and Node/), postedAt: new Date(1796562457 * 1000) },
      expect.objectContaining({ title: 'React Native Developer', location: 'India, Bangladesh', snippet: 'Mobile apps for clinics.' }),
    ]);
  });
});

describe('RemoteOkAdapter', () => {
  it('skips the legal notice, filters by keyword and always links back to Remote OK', async () => {
    const { http } = fakeHttp({ 'https://remoteok.com/api': remoteok });
    const r = await new RemoteOkAdapter(http).run(q());
    expect(r.errors).toEqual([]);
    expect(r.leads).toEqual([
      { source: 'REMOTEOK', externalId: '1138621', url: 'https://remoteok.com/remote-jobs/remote-senior-react-engineer-ruvixx-1138621', title: 'Senior React Engineer',
        company: 'Ruvixx', location: 'Latin America', remote: true, snippet: expect.stringContaining('React and TypeScript'), postedAt: new Date(1796475604 * 1000) },
      // Off-site url replaced by the job's own Remote OK page.
      expect.objectContaining({ externalId: '1138620', url: 'https://remoteok.com/remote-jobs/remote-react-developer-gno-1138620', location: null }),
    ]);
  });

  it('reports an unreadable answer as an error', async () => {
    const { http } = fakeHttp({ 'https://remoteok.com/api': new SyntaxError('bad') });
    expect(await new RemoteOkAdapter(http).run(q())).toEqual({ leads: [], errors: [{ board: 'remoteok', message: 'The source sent an unreadable response' }] });
  });
});

describe('mapLimit', () => {
  it('keeps input order', async () => {
    expect(await mapLimit([30, 10, 20], 2, async (n) => { await new Promise((r) => setTimeout(r, n)); return n * 2; })).toEqual([60, 20, 40]);
  });
});
