// Per-platform length and hashtag rules. Pure so they are unit-tested directly; the web composer mirrors countChars().
export const PLATFORMS = ['LINKEDIN', 'X', 'FACEBOOK'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface PlatformRule { label: string; maxChars: number; maxHashtags: number }

export const PLATFORM_RULES: Record<Platform, PlatformRule> = {
  X: { label: 'X', maxChars: 280, maxHashtags: 3 },
  LINKEDIN: { label: 'LinkedIn', maxChars: 3000, maxHashtags: 5 },
  FACEBOOK: { label: 'Facebook', maxChars: 63206, maxHashtags: 5 },
};

/** X shortens every link to t.co, so each URL costs 23 characters regardless of its length. */
export const X_URL_LENGTH = 23;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s]+/gi;

/** "#Open Source!" -> "OpenSource". Empty string when nothing usable is left. */
export const normalizeHashtag = (t: string) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 50);

/** The text that would actually be posted: body, then hashtags on their own line. */
export function compose(body: string, hashtags: string[] = []): string {
  const tags = hashtags.map(normalizeHashtag).filter(Boolean).map((t) => `#${t}`).join(' ');
  return tags ? `${body.trim()}\n\n${tags}` : body.trim();
}

/** Characters as the platform counts them (code points; URLs weighted on X). */
export function countChars(platform: Platform, text: string): number {
  if (platform !== 'X') return [...text].length;
  let n = 0;
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    n += [...text.slice(last, m.index)].length + X_URL_LENGTH;
    last = m.index! + m[0].length;
  }
  return n + [...text.slice(last)].length;
}

export function validatePost(platform: Platform, body: string, hashtags: string[] = []): string[] {
  const rule = PLATFORM_RULES[platform];
  const issues: string[] = [];
  if (!body.trim()) issues.push('Post body is empty');
  const tags = hashtags.map(normalizeHashtag).filter(Boolean);
  if (tags.length > rule.maxHashtags) issues.push(`${rule.label} allows at most ${rule.maxHashtags} hashtags`);
  const n = countChars(platform, compose(body, hashtags));
  if (n > rule.maxChars) issues.push(`${rule.label} posts are limited to ${rule.maxChars} characters (this one is ${n})`);
  return issues;
}

/** Drops extra hashtags and trims the body on a word boundary so compose() fits the platform. */
export function fitToPlatform(platform: Platform, body: string, hashtags: string[] = []): { body: string; hashtags: string[] } {
  const rule = PLATFORM_RULES[platform];
  const tags = [...new Set(hashtags.map(normalizeHashtag).filter(Boolean))].slice(0, rule.maxHashtags);
  let text = body.trim();
  if (countChars(platform, compose(text, tags)) <= rule.maxChars) return { body: text, hashtags: tags };
  const words = text.split(/(\s+)/);
  while (words.length && countChars(platform, compose(words.join('').trimEnd() + '…', tags)) > rule.maxChars) words.pop();
  text = words.join('').trimEnd();
  if (!text) {
    // Hashtags alone don't fit: drop them and hard-cut the body.
    return { body: [...body.trim()].slice(0, rule.maxChars - 1).join('') + '…', hashtags: [] };
  }
  return { body: text + '…', hashtags: tags };
}
