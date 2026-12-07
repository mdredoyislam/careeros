// Client mirror of the discovery API: types and the pure helpers the page and tests share.

/** Sources a saved search can pick. */
export const SOURCES = [
  'BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'EMAIL_ALERTS', 'GMAIL_ALERTS', 'REMOTIVE', 'ARBEITNOW', 'JOBICY', 'HIMALAYAS', 'REMOTEOK', 'GREENHOUSE', 'LEVER', 'ASHBY', 'WORKABLE', 'RSS',
] as const;
/** Sources found through the server's web search; they report "not set up" when it isn't configured. */
export const WEB_SEARCH_SOURCES: SearchSource[] = ['LINKEDIN', 'FACEBOOK', 'X'];
export type SearchSource = (typeof SOURCES)[number];
/** Any lead source: UPWORK leads arrive from the marketplace agent, never from a saved search. */
export type Source = SearchSource | 'UPWORK';
export type Schedule = 'OFF' | 'DAILY' | 'WEEKLY';
export type LeadStatus = 'NEW' | 'SAVED' | 'DISMISSED' | 'IMPORTED';
export type Tone = 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'outline';

export interface SavedSearch {
  id: string; name: string; keywords: string[]; location: string | null; remoteOnly: boolean; sources: SearchSource[]; boards: string[];
  cvId: string | null; minScore: number; schedule: Schedule; autoDraft: boolean; maxDrafts: number;
  autoRequestApproval: boolean; autoSubmit: boolean; autoTailor?: boolean; lastRunAt: string | null; createdAt: string; _count?: { leads: number };
}
export interface Lead {
  id: string; searchId: string | null; source: Source; url: string | null; title: string; company: string; location: string | null;
  remote: boolean; snippet: string; postedAt: string | null; applyEmail?: string | null; score: number | null; status: LeadStatus; jobId: string | null; foundAt: string;
  search: { id: string; name: string } | null;
}
export interface LeadPage { items: Lead[]; nextCursor: string | null }
export interface RunSummary { found: number; created: number; updated: number; errors: { source: Source; message: string }[]; leads: { id: string; score: number | null }[] }
export type SearchInput = Omit<SavedSearch, 'id' | 'lastRunAt' | 'createdAt' | '_count'>;

/**
 * `credit`: the source's API terms ask for visible attribution, so the posting link names it.
 * `follow`: Remote OK's terms ask for a followed link back (no nofollow).
 */
export const SOURCE_META: Record<Source, { label: string; hint: string; needsBoards?: string; credit?: boolean; follow?: boolean }> = {
  BDJOBS: { label: 'bdjobs', hint: 'Bangladesh jobs, no login needed', credit: true },
  LINKEDIN: { label: 'LinkedIn', hint: 'Public job posts via web search', credit: true },
  FACEBOOK: { label: 'Facebook', hint: 'Public hiring posts and groups', credit: true },
  X: { label: 'X (Twitter)', hint: 'Public hiring posts', credit: true },
  EMAIL_ALERTS: { label: 'Email alerts', hint: 'Job alerts in your connected email' },
  REMOTIVE: { label: 'Remotive', hint: 'Remote jobs worldwide' },
  ARBEITNOW: { label: 'Arbeitnow', hint: 'Europe, many in Germany' },
  JOBICY: { label: 'Jobicy', hint: 'Remote jobs, newest first', credit: true },
  HIMALAYAS: { label: 'Himalayas', hint: 'Remote jobs with salary data', credit: true },
  REMOTEOK: { label: 'Remote OK', hint: 'Remote tech and startup jobs', credit: true, follow: true },
  GREENHOUSE: { label: 'Greenhouse', hint: 'Company career boards', needsBoards: 'greenhouse' },
  LEVER: { label: 'Lever', hint: 'Company career boards', needsBoards: 'lever' },
  ASHBY: { label: 'Ashby', hint: 'Company career boards', needsBoards: 'ashby' },
  WORKABLE: { label: 'Workable', hint: 'Company career boards', needsBoards: 'workable' },
  RSS: { label: 'RSS feeds', hint: 'Any job feed URL', needsBoards: 'rss' },
  GMAIL_ALERTS: { label: 'Gmail alerts', hint: 'Job alert emails (connect Google)' },
  UPWORK: { label: 'Upwork', hint: '' },
};

export const MAX_KEYWORDS = 10;
export const MAX_KEYWORD_LEN = 60;
export const MAX_BOARDS = 20;
// Mirrors the API's BOARD_RE so mistakes surface before submit.
const BOARD_RE = /^(?:(?:greenhouse|lever|ashby|workable):[a-z0-9-]{1,64}|rss:https?:\/\/\S{1,2000})$/i;

/** Splits the boards textarea (one per line, commas ok) into valid entries and the lines that are not. */
export function parseBoards(text: string): { boards: string[]; invalid: string[] } {
  const lines = [...new Set(text.split(/[\n,]/).map((l) => l.trim()).filter(Boolean))];
  return { boards: lines.filter((l) => BOARD_RE.test(l)), invalid: lines.filter((l) => !BOARD_RE.test(l)) };
}

/** Adds chips from typed text ("react, node"), deduped case-insensitively and capped. */
export function addKeywords(current: string[], typed: string): string[] {
  const out = [...current];
  for (const k of typed.split(',').map((s) => s.trim().slice(0, MAX_KEYWORD_LEN)).filter(Boolean)) {
    if (out.length >= MAX_KEYWORDS) break;
    if (!out.some((x) => x.toLowerCase() === k.toLowerCase())) out.push(k);
  }
  return out;
}

export const scoreTone = (s: number | null | undefined): Tone => (s == null ? 'outline' : s >= 80 ? 'success' : s >= 60 ? 'brand' : 'outline');

/** External links come from job boards: only http(s) becomes an href. */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function runToast(r: RunSummary): { title: string; description?: string; tone: 'success' | 'warning' } {
  const title = r.found ? `${r.found} match${r.found === 1 ? '' : 'es'}: ${r.created} new, ${r.updated} already seen` : 'No new matches this time';
  return r.errors.length
    ? { title, description: `${r.errors.length} source${r.errors.length === 1 ? '' : 's'} failed: ${r.errors.map((e) => SOURCE_META[e.source]?.label ?? e.source).join(', ')}`, tone: 'warning' }
    : { title, tone: 'success' };
}

export const emptySearch = (): SearchInput => ({
  name: '', keywords: [], location: null, remoteOnly: false, sources: ['BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'REMOTIVE'], boards: [], cvId: null,
  minScore: 60, schedule: 'OFF', autoDraft: false, maxDrafts: 3, autoRequestApproval: false, autoSubmit: false, autoTailor: false,
});

/** One-click autopilot: daily search, drafts (tailoring weak matches), sent for approval. Nothing is submitted before a human approves. */
export const autopilotSearch = (): SearchInput => ({
  ...emptySearch(), name: 'Autopilot', schedule: 'DAILY', autoDraft: true, maxDrafts: 5,
  autoRequestApproval: true, autoSubmit: true, autoTailor: true,
});
