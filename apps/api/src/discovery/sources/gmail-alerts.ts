// Job-alert emails from the user's Gmail (read-only scope) as discovery leads.
// Extract only: title/company/link come from the message itself, and a message we can't parse is skipped.
import { Inject, Injectable } from '@nestjs/common';
import { OAuthHttp } from '../../oauth/oauth-http';
import { OAUTH_TOKENS, OAuthUnavailableError, type OAuthTokens } from '../../oauth/tokens.contract';
import type { RawLead, SearchQuery, SourceAdapter, SourceContext } from './types';

export const ALERT_SENDERS = ['jobalerts-noreply@linkedin.com', 'alert@indeed.com', 'bdjobs.com', 'glassdoor.com', 'upwork.com', 'himalayas.app'];
export const GMAIL_QUERY = `from:(${ALERT_SENDERS.join(' OR ')}) newer_than:14d`;
const API = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
const MAX = 20;

interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[] }
export interface GmailMessage {
  id: string;
  internalDate?: string;
  payload?: Part & { headers?: { name: string; value: string }[] };
}

const b64 = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** Plain-text body: prefers text/plain, else strips text/html. */
export function bodyText(p: Part | undefined): string {
  const find = (x: Part | undefined, type: string): string | null => {
    if (!x) return null;
    if (x.mimeType === type && x.body?.data) return b64(x.body.data);
    for (const c of x.parts ?? []) { const r = find(c, type); if (r) return r; }
    return null;
  };
  const plain = find(p, 'text/plain');
  if (plain) return plain;
  const html = find(p, 'text/html');
  if (!html) return '';
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>/gi, ' $1 ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const JOB_LINK = /https?:\/\/(?:[\w-]+\.)*(?:linkedin\.com\/(?:comm\/)?jobs\/view\/\d+|indeed\.com\/(?:viewjob|rc\/clk|pagead\/clk)[^\s"'<>)]*|bdjobs\.com\/[^\s"'<>)]*(?:jobdetail|JobDetails)[^\s"'<>)]*|glassdoor\.[a-z.]+\/(?:job-listing|partner\/jobListing)[^\s"'<>)]*|himalayas\.app\/companies\/[\w-]+\/jobs\/[\w-]+)/i;
// Upwork job ids are "~" + base-36ish token: /jobs/~01ab…, /jobs/Title_~01ab…, /freelance-jobs/apply/Title_~01ab…/. Tracking query dropped.
const UPWORK_LINK = /https?:\/\/(?:www\.)?upwork\.com\/(?:jobs\/(?:[\w%-]*_)?|freelance-jobs\/apply\/[\w%-]*_)~[0-9a-z]{6,40}\/?/i;
const fromUpwork = (from: string) => /@(?:[\w-]+\.)*upwork\.com>?\s*$/i.test(from.trim());

/**
 * Subject patterns the alert senders use, e.g. "Senior Engineer at Acme", "Acme is hiring: Senior Engineer",
 * "Senior Engineer - Acme - Dhaka". Returns null rather than guessing.
 */
export function parseSubject(subject: string): { title: string; company: string } | null {
  const s = clean(subject).replace(/^(new job|job alert|jobs? for you|recommended)[:!-]\s*/i, '');
  let m = s.match(/^(.{2,120}?) (?:at|@) (.{2,80}?)(?:\s+(?:and \d+ more|in .+|[-|–].*))?$/i);
  if (m && !/\bjobs?\b/i.test(m[1])) return { title: clean(m[1]), company: clean(m[2]) };
  m = s.match(/^(.{2,80}?) is hiring(?: a| an)?[:!-]?\s+(.{2,120}?)\.?$/i);
  if (m) return { title: clean(m[2]), company: clean(m[1]) };
  m = s.match(/^(.{2,120}?) [-–|] (.{2,80}?)(?: [-–|] .+)?$/);
  if (m && !/\b(alert|jobs)\b/i.test(m[1])) return { title: clean(m[1]), company: clean(m[2]) };
  return null;
}

/**
 * Upwork single-job alerts: the subject is the job title ("New job: …"), and clients are never named, so company stays
 * "Unknown". Digests ("5 new jobs…") and mails without a job link are skipped. Titles keep their " - " parts.
 */
export function parseUpworkSubject(subject: string): string | null {
  const s = clean(subject);
  const m = s.match(/^(?:new job|job alert|new job alert|job recommendation)s?(?: for you)?[:!-]\s*(.{3,200}?)(?:\s+[-|–]\s+upwork)?$/i);
  if (!m || /^\d+\b|\bjobs\b/i.test(m[1])) return null;
  return clean(m[1].replace(/^["“](.*)["”]$/, '$1'));
}

export function parseMessage(msg: GmailMessage): RawLead | null {
  const h = (n: string) => msg.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? '';
  const date = msg.internalDate ? new Date(Number(msg.internalDate)) : null;
  return parseAlert({ id: msg.id, from: h('from'), subject: h('subject'), text: bodyText(msg.payload), date }, 'GMAIL_ALERTS');
}

/** Any mailbox's alert email, already decoded: the same rules as Gmail (title/company/link from the message only). */
export function parseAlert(m: { id: string; from: string; subject: string; text: string; date: Date | null }, source: 'GMAIL_ALERTS' | 'EMAIL_ALERTS'): RawLead | null {
  const { subject, text } = m;
  const upwork = fromUpwork(m.from);
  let parsed: { title: string; company: string } | null;
  let url: string | null;
  if (upwork) {
    const title = parseUpworkSubject(subject);
    url = text.match(UPWORK_LINK)?.[0] ?? null;
    parsed = title && url ? { title, company: 'Unknown' } : null;
  } else {
    parsed = parseSubject(subject);
    url = text.match(JOB_LINK)?.[0] ?? null;
  }
  if (!parsed) return null;
  const date = m.date;
  return {
    source, externalId: m.id, url, title: parsed.title.slice(0, 200), company: parsed.company.slice(0, 120),
    location: null, remote: /\bremote\b/i.test(subject), snippet: clean(text).slice(0, 4000), postedAt: date && !isNaN(+date) ? date : null,
  };
}

@Injectable()
export class GmailAlertsSource implements SourceAdapter {
  readonly source = 'GMAIL_ALERTS' as const;
  constructor(@Inject(OAUTH_TOKENS) private tokens: OAuthTokens, private http: OAuthHttp) {}

  async fetch(_q: SearchQuery, ctx: SourceContext): Promise<RawLead[]> {
    if (!ctx.connectionId) throw new OAuthUnavailableError('Pick a connected Gmail account for job alerts');
    const { token, scopes } = await this.tokens.accessToken(ctx.workspaceId, ctx.connectionId);
    if (!scopes.includes('https://www.googleapis.com/auth/gmail.readonly')) throw new OAuthUnavailableError('Gmail read access was not granted');
    const list = await this.http.getJson<{ messages?: { id: string }[] }>(`${API}?${new URLSearchParams({ q: GMAIL_QUERY, maxResults: String(MAX) })}`, token);
    if (list.status !== 200) throw new Error(`Gmail list failed (${list.status})`);
    const ids = (list.json.messages ?? []).slice(0, MAX).map((m) => m.id).filter((id) => /^[\w-]+$/.test(id));
    const msgs = await Promise.all(ids.map((id) => this.http.getJson<GmailMessage>(`${API}/${id}?format=full`, token).catch(() => null)));
    return msgs.flatMap((r) => (r && r.status === 200 ? [parseMessage(r.json)].filter((x): x is RawLead => !!x) : []));
  }
}
