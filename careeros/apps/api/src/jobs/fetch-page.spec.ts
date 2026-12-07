import { fetchPage, FetchPageError, type Hop } from './fetch-page';
import { UnsafeUrlError } from './net-guard';

const dns = async (h: string) => {
  const map: Record<string, string> = { 'a.test': '93.184.216.34', 'b.test': '93.184.216.35', 'evil.test': '169.254.169.254' };
  if (!map[h]) throw new Error('ENOTFOUND');
  return [{ address: map[h], family: 4 }];
};

describe('fetchPage', () => {
  it('re-checks every redirect hop and connects to the vetted address', async () => {
    const seen: string[] = [];
    const open = async (url: URL, address: string): Promise<Hop> => {
      seen.push(`${url.hostname}@${address}`);
      return url.hostname === 'a.test' ? { status: 302, location: 'http://b.test/job' } : { status: 200, body: '<p>ok</p>', contentType: 'text/html' };
    };
    const r = await fetchPage('http://a.test/', { resolve: dns, open });
    expect(r.url).toBe('http://b.test/job');
    expect(seen).toEqual(['a.test@93.184.216.34', 'b.test@93.184.216.35']);
  });

  it('refuses a redirect into a private network', async () => {
    const open = async (): Promise<Hop> => ({ status: 301, location: 'http://evil.test/latest/meta-data' });
    await expect(fetchPage('http://a.test/', { resolve: dns, open })).rejects.toBeInstanceOf(UnsafeUrlError);
    const toLoopback = async (): Promise<Hop> => ({ status: 307, location: 'http://127.0.0.1:6379/' });
    await expect(fetchPage('http://a.test/', { resolve: dns, open: toLoopback })).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it('stops after 3 redirects', async () => {
    let n = 0;
    const open = async (): Promise<Hop> => ({ status: 302, location: `http://a.test/${++n}` });
    await expect(fetchPage('http://a.test/', { resolve: dns, open })).rejects.toThrow('Too many redirects');
    expect(n).toBe(4); // the original request + 3 followed redirects
  });

  it('rejects non-HTML and error responses', async () => {
    await expect(fetchPage('http://a.test/', { resolve: dns, open: async () => ({ status: 200, body: '', contentType: 'application/pdf' }) })).rejects.toBeInstanceOf(FetchPageError);
    await expect(fetchPage('http://a.test/', { resolve: dns, open: async () => ({ status: 404, body: '' }) })).rejects.toBeInstanceOf(FetchPageError);
  });
});

describe('openPinned (real socket)', () => {
  // The guard is bypassed here on purpose: we only test that the socket goes to the given address and the cap holds.
  const http = require('node:http') as typeof import('node:http');
  let server: import('node:http').Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/big') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('x'.repeat(2 * 1024 * 1024 + 10)); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<p>host=${req.headers.host}</p>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('connects to the pinned address while keeping the Host header', async () => {
    const { openPinned } = await import('./fetch-page');
    const r = await openPinned(new URL(`http://jobs.never-resolves.invalid:${port}/`), '127.0.0.1', 4, Date.now() + 5000);
    expect(r.body).toContain(`host=jobs.never-resolves.invalid:${port}`);
  });

  it('aborts bodies over 2MB', async () => {
    const { openPinned } = await import('./fetch-page');
    await expect(openPinned(new URL(`http://x.invalid:${port}/big`), '127.0.0.1', 4, Date.now() + 5000)).rejects.toThrow('too large');
  });
});
