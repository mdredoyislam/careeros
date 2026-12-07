// Tiny RSS 2.0 / Atom parser. Regex-based on purpose: feeds are small, we need five fields, and a real XML parser
// would be a new dependency. Everything it returns is plain text; markup in feeds is untrusted and stripped.
import { decodeEntities, htmlToText } from '../../jobs/extract';

export interface FeedItem { title: string; link: string | null; id: string | null; published: string | null; summary: string; author: string | null }

const MAX_ITEMS = 200; // parse bound; adapters cap to 50 after filtering

const escapeTag = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unCdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** Raw inner XML of the first <tag>…</tag> (namespace prefix exact, e.g. "dc:creator"). */
function inner(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${escapeTag(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeTag(tag)}\\s*>`, 'i'));
  return m ? m[1] : null;
}

/** Text content: CDATA unwrapped, entities decoded, then any HTML inside stripped. */
function text(xml: string, ...tags: string[]): string | null {
  for (const t of tags) {
    const raw = inner(xml, t);
    if (raw == null) continue;
    const out = htmlToText(decodeEntities(unCdata(raw)));
    if (out) return out;
  }
  return null;
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])([^"']*)\\1`, 'i'))?.[2] ?? null;

/** Atom: prefer rel="alternate" (or no rel); RSS: <link>text</link>. */
function link(entry: string, atom: boolean): string | null {
  if (atom) {
    const tags = entry.match(/<link\b[^>]*>/gi) ?? [];
    const pick = tags.find((t) => !attr(t, 'rel') || attr(t, 'rel') === 'alternate') ?? tags[0];
    const href = pick ? attr(pick, 'href') : null;
    return href ? decodeEntities(href).trim() : null;
  }
  const raw = inner(entry, 'link');
  return raw ? decodeEntities(unCdata(raw)).trim() || null : null;
}

export function parseFeed(xml: string): FeedItem[] {
  const body = xml.replace(/<!--[\s\S]*?-->/g, '');
  const atom = !/<item[\s>]/i.test(body) && /<entry[\s>]/i.test(body);
  const re = atom ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry\s*>/gi : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi;
  const items: FeedItem[] = [];
  for (const m of body.matchAll(re)) {
    if (items.length >= MAX_ITEMS) break;
    const e = m[1];
    const title = text(e, 'title');
    if (!title) continue;
    // Atom <author> wraps <name>; RSS <author> is often "mail@x (Name)": keep it as written.
    const authorRaw = inner(e, 'author');
    const author = text(e, 'dc:creator') ?? (authorRaw != null ? (text(authorRaw, 'name') ?? text(e, 'author')) : null);
    items.push({
      title: title.replace(/\s+/g, ' '),
      link: link(e, atom),
      id: text(e, atom ? 'id' : 'guid'),
      published: text(e, ...(atom ? ['published', 'updated'] : ['pubDate', 'dc:date', 'updated'])),
      summary: text(e, ...(atom ? ['summary', 'content'] : ['description', 'content:encoded'])) ?? '',
      author: author || null,
    });
  }
  return items;
}
