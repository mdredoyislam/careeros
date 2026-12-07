// Verification codes and links from the user's Gmail (gmail.readonly), for the Upwork/Fiverr login step.
// Strict on purpose: only the site's own senders, only mail received after the login attempt began, only a 4-8 digit
// code or an https link on that same site. Codes are never logged, stored or returned by the API.
import type { Site, Verification } from './sites/common';
import { onSite } from './sites/common';

export interface GmailHeader { name: string; value: string }
interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[] }
export interface GmailMessage { id: string; internalDate?: string; payload?: Part & { headers?: GmailHeader[] } }

export const SITE_DOMAIN: Record<Site, 'upwork.com' | 'fiverr.com'> = { UPWORK: 'upwork.com', FIVERR: 'fiverr.com' };

/** Gmail search for the site's mail after `since` (epoch seconds; Gmail's after: is inclusive to the second). */
export function gmailQuery(site: Site, since: Date): string {
  return `from:${SITE_DOMAIN[site]} after:${Math.floor(since.getTime() / 1000)}`;
}

const b64 = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

function partText(p: Part | undefined, type: string): string | null {
  if (!p) return null;
  if (p.mimeType === type && p.body?.data) return b64(p.body.data);
  for (const c of p.parts ?? []) {
    const r = partText(c, type);
    if (r) return r;
  }
  return null;
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Text and links of a message. Links come from hrefs (HTML) and bare URLs (plain text). */
export function messageContent(msg: GmailMessage): { text: string; links: string[] } {
  const html = partText(msg.payload, 'text/html');
  const plain = partText(msg.payload, 'text/plain');
  const links = new Set<string>();
  for (const m of (html ?? '').matchAll(/href\s*=\s*["']([^"']+)["']/gi)) links.add(decode(m[1]));
  for (const m of (plain ?? '').matchAll(/https:\/\/[^\s"'<>)\]]+/gi)) links.add(m[0]);
  const text = plain ?? decode((html ?? '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|td|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' '));
  return { text: text.replace(/[ \t]+/g, ' '), links: [...links] };
}

/** Sender address domain is the site's domain or a subdomain of it ("Upwork <donotreply@upwork.com>"). */
export function fromSite(from: string, site: Site): boolean {
  const addr = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
  const domain = addr.split('@')[1] ?? '';
  const want = SITE_DOMAIN[site];
  return domain === want || domain.endsWith(`.${want}`);
}

const CODE_NEAR = /(?:code|passcode|pin|one[- ]time|verification|verify|otp)[^0-9]{0,60}?\b(\d{4,8})\b|\b(\d{4,8})\b[^0-9]{0,40}?(?:is your|as your|verification|code)/i;
const VERIFY_LINK = /verif|confirm|device|auth|login|signin|sign-in|token|otp|magic/i;

/**
 * The code or link in one message, or null. A code must sit next to code-ish words (so order numbers, years and
 * prices are ignored); a link must be https on the site's own domain and look like a verification link.
 */
export function extractVerification(text: string, links: string[], site: Site): Verification {
  const flat = text.replace(/\s+/g, ' ');
  const m = flat.match(CODE_NEAR);
  const code = m?.[1] ?? m?.[2];
  if (code && !/^(19|20)\d{2}$/.test(code)) return { code };
  for (const l of links) {
    const u = onSite(l, SITE_DOMAIN[site]);
    if (u && VERIFY_LINK.test(u.pathname + u.search) && !/unsubscribe|privacy|terms|help|support/i.test(u.pathname)) return { link: u.href };
  }
  return null;
}

/** Newest qualifying message's verification, ignoring anything from another sender or from before `since`. */
export function pickVerification(msgs: GmailMessage[], site: Site, since: Date): Verification {
  const sorted = [...msgs].sort((a, b) => Number(b.internalDate ?? 0) - Number(a.internalDate ?? 0));
  for (const msg of sorted) {
    const at = Number(msg.internalDate ?? 0);
    if (!at || at < since.getTime()) continue;
    const from = msg.payload?.headers?.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
    if (!fromSite(from, site)) continue;
    const { text, links } = messageContent(msg);
    const subject = msg.payload?.headers?.find((h) => h.name.toLowerCase() === 'subject')?.value ?? '';
    const v = extractVerification(`${subject}\n${text}`, links, site);
    if (v) return v;
  }
  return null;
}
