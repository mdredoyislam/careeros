// Turns a fetched job page into fields. Deterministic and offline: JSON-LD JobPosting first (most boards ship it
// for Google Jobs), then OpenGraph, then <title>.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|head|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const meta = (html: string, key: string) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  const v = tag?.match(/content=["']([^"']*)["']/i)?.[1];
  return v ? decodeEntities(v).trim() : undefined;
};

interface LdJob {
  '@type'?: string | string[]; title?: string; description?: string; hiringOrganization?: { name?: string } | string;
  jobLocation?: unknown; jobLocationType?: string; baseSalary?: { currency?: string; value?: { minValue?: number; maxValue?: number; value?: number; unitText?: string } };
}

function findJobLd(html: string): LdJob | undefined {
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue; // malformed blocks are common; try the next one
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const n = stack.pop();
      if (Array.isArray(n)) stack.push(...n);
      else if (n && typeof n === 'object') {
        const t = (n as LdJob)['@type'];
        if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) return n as LdJob;
        const graph = (n as { '@graph'?: unknown })['@graph'];
        if (graph) stack.push(graph);
      }
    }
  }
}

function ldLocation(loc: unknown): string | undefined {
  const first = Array.isArray(loc) ? loc[0] : loc;
  const a = (first as { address?: Record<string, string> | string })?.address;
  if (typeof a === 'string') return a;
  if (a) return [a.addressLocality, a.addressRegion, a.addressCountry].filter((x) => typeof x === 'string' && x).join(', ') || undefined;
}

export interface ExtractedJob { title: string; company: string; location?: string; remote: boolean; description: string; salary?: string }

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

export function extractJob(html: string, pageUrl: string): ExtractedJob {
  const ld = findJobLd(html);
  const bodyText = htmlToText(html);
  const ogTitle = meta(html, 'og:title') ?? decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').trim();
  // og:title is usually "Role at Company" or "Role - Company | Board": split it when JSON-LD is missing.
  const split = ogTitle.match(/^(.+?)\s+(?:at|@|-|–|—|\|)\s+(.+?)(?:\s*[|–—-]\s*.+)?$/i);
  const org = typeof ld?.hiringOrganization === 'string' ? ld.hiringOrganization : ld?.hiringOrganization?.name;
  const host = (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { return ''; } })();

  const title = (ld?.title ?? split?.[1] ?? ogTitle).trim() || 'Untitled role';
  const company = (org ?? split?.[2] ?? meta(html, 'og:site_name') ?? host).trim() || 'Unknown company';
  const description = ld?.description ? htmlToText(decodeEntities(ld.description)) : (meta(html, 'og:description') && bodyText.length < 200 ? meta(html, 'og:description')! : bodyText);
  const v = ld?.baseSalary?.value;
  const salary = v && (v.minValue || v.value)
    ? `${ld!.baseSalary!.currency ?? ''} ${v.minValue ?? v.value}${v.maxValue ? `–${v.maxValue}` : ''}${v.unitText ? ` / ${v.unitText.toLowerCase()}` : ''}`.trim()
    : undefined;

  return {
    title: clip(decodeEntities(title), 200),
    company: clip(decodeEntities(company), 200),
    location: ldLocation(ld?.jobLocation)?.slice(0, 200),
    remote: ld?.jobLocationType === 'TELECOMMUTE' || /\bremote\b/i.test(`${title} ${description.slice(0, 2000)}`),
    description: clip(description, 50_000),
    salary,
  };
}

/** Known boards get their own source tag; everything else is a generic URL import. */
export function sourceFor(url: string): 'LINKEDIN' | 'BDJOBS' | 'GLASSDOOR' | 'UPWORK' | 'FIVERR' | 'URL' {
  const h = (() => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } })();
  const is = (d: string) => h === d || h.endsWith(`.${d}`);
  if (is('linkedin.com')) return 'LINKEDIN';
  if (is('bdjobs.com')) return 'BDJOBS';
  if (is('glassdoor.com')) return 'GLASSDOOR';
  if (is('upwork.com')) return 'UPWORK';
  if (is('fiverr.com')) return 'FIVERR';
  return 'URL';
}
