// Mirrors apps/api/src/content/platform.ts and workflow.ts so the composer counts exactly like the API validates.
import { can, type Role } from '@careeros/shared';

export const PLATFORMS = ['LINKEDIN', 'X', 'FACEBOOK'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type PostStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SCHEDULED' | 'READY' | 'PUBLISHED' | 'FAILED' | 'CANCELLED';
export const TONES = ['professional', 'friendly', 'enthusiastic', 'reflective'] as const;
export type Tone = (typeof TONES)[number];

export const PLATFORM_RULES: Record<Platform, { label: string; maxChars: number; maxHashtags: number }> = {
  LINKEDIN: { label: 'LinkedIn', maxChars: 3000, maxHashtags: 5 },
  X: { label: 'X', maxChars: 280, maxHashtags: 3 },
  FACEBOOK: { label: 'Facebook', maxChars: 63206, maxHashtags: 5 },
};

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s]+/gi;
export const normalizeHashtag = (t: string) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 50);

export function compose(body: string, hashtags: string[] = []) {
  const tags = hashtags.map(normalizeHashtag).filter(Boolean).map((t) => `#${t}`).join(' ');
  return tags ? `${body.trim()}\n\n${tags}` : body.trim();
}

export function countChars(platform: Platform, text: string) {
  if (platform !== 'X') return [...text].length;
  let n = 0;
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    n += [...text.slice(last, m.index)].length + 23;
    last = m.index! + m[0].length;
  }
  return n + [...text.slice(last)].length;
}

/** "career, #OpenSource  tips" -> ['career', 'OpenSource', 'tips'] */
export const parseHashtags = (s: string) => [...new Set(s.split(/[\s,]+/).map(normalizeHashtag).filter(Boolean))];

export interface UserBrief { id: string; name: string; email: string }
export interface PostEvent { id: string; from: PostStatus | null; to: PostStatus; note: string | null; createdAt: string; actor: UserBrief | null }
export interface Post {
  id: string; platform: Platform; body: string; hashtags: string[]; status: PostStatus; source: string;
  scheduledFor: string | null; readyAt: string | null; approvedAt: string | null; error: string | null;
  autoPublish?: boolean; connectionId?: string | null; publishedAt?: string | null; externalUrl?: string | null;
  createdAt: string; updatedAt: string; createdBy: UserBrief; approvedBy: UserBrief | null; events?: PostEvent[];
}
export interface Variant { body: string; hashtags: string[]; source: 'ai' | 'rules' }

export const STATUS_META: Record<PostStatus, { label: string; tone: 'default' | 'brand' | 'success' | 'warning' | 'danger' | 'outline' }> = {
  DRAFT: { label: 'Draft', tone: 'default' },
  PENDING_APPROVAL: { label: 'Awaiting approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  SCHEDULED: { label: 'Scheduled', tone: 'brand' },
  READY: { label: 'Ready to post', tone: 'success' },
  PUBLISHED: { label: 'Published', tone: 'brand' },
  FAILED: { label: 'Failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'outline' },
};

export type PostAction = 'edit' | 'submit' | 'approve' | 'reject' | 'schedule' | 'cancel' | 'markPublished';
const ACTIONS: Record<PostAction, { from: PostStatus[]; perm: 'content.write' | 'content.approve' }> = {
  edit: { from: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'FAILED', 'CANCELLED'], perm: 'content.write' },
  submit: { from: ['DRAFT', 'FAILED'], perm: 'content.write' },
  approve: { from: ['PENDING_APPROVAL'], perm: 'content.approve' },
  reject: { from: ['PENDING_APPROVAL'], perm: 'content.approve' },
  schedule: { from: ['APPROVED', 'SCHEDULED'], perm: 'content.write' },
  cancel: { from: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'READY'], perm: 'content.write' },
  markPublished: { from: ['READY'], perm: 'content.write' },
};

/** Platforms with a publishing API, the scope a connection needs to post, and what its account is called. Mirrors the API's AUTO_PUBLISH. */
export const AUTO_PUBLISH: Record<Platform, { scope: string; account: string; connect: string }> = {
  LINKEDIN: { scope: 'w_member_social', account: 'LinkedIn account', connect: 'Connect LinkedIn' },
  X: { scope: 'tweet.write', account: 'X account', connect: 'Sign in with X' },
  FACEBOOK: { scope: 'pages_manage_posts', account: 'Facebook Page', connect: 'Connect a Facebook Page' },
};
export const canAutoPublish = (platform: Platform) => platform in AUTO_PUBLISH;

export interface ConnectionBrief { id: string; platform: string; label: string; status: string; authType?: 'PASSWORD' | 'OAUTH'; scopes?: string[] }
/** OAuth accounts that could publish a `platform` post, each with why it can't (if it can't). Mirrors the API's schedule check. */
export const publishConnections = (platform: Platform, cs: ConnectionBrief[] | undefined) =>
  (cs ?? []).filter((c) => c.platform === platform && c.authType === 'OAUTH').map((c) => ({
    ...c,
    problem: c.status !== 'CONNECTED' ? 'needs reconnecting' : !(c.scopes ?? []).includes(AUTO_PUBLISH[platform].scope) ? 'no posting permission' : null,
  }));
export const linkedInOAuthConnections = (cs: ConnectionBrief[] | undefined) => publishConnections('LINKEDIN', cs);

export const safeHttps = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : undefined);

export function canDo(role: Role | undefined, status: PostStatus, action: PostAction) {
  const a = ACTIONS[action];
  return !!role && can(role, a.perm) && a.from.includes(status);
}

/** Monday 00:00 local of the week containing `d`. */
export function startOfWeek(d: Date) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
}

/** 7 day buckets from `weekStart`, each with the posts scheduled that day, sorted by time. */
export function weekBuckets(posts: Post[], weekStart: Date) {
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(weekStart);
    day.setDate(day.getDate() + i);
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const items = posts
      .filter((p) => p.scheduledFor && ['SCHEDULED', 'READY'].includes(p.status))
      .filter((p) => { const t = new Date(p.scheduledFor!); return t >= day && t < next; })
      .sort((a, b) => a.scheduledFor!.localeCompare(b.scheduledFor!));
    return { day, items };
  });
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
