// Deterministic (offline / FREE plan) post drafts, and the guard applied to AI drafts.
// Templates only restate the user's topic and facts: nothing here may claim an achievement they didn't give us.
import { fitToPlatform, PLATFORM_RULES, type Platform } from './platform';

export const TONES = ['professional', 'friendly', 'enthusiastic', 'reflective'] as const;
export type Tone = (typeof TONES)[number];

export interface DraftInput { platform: Platform; topic: string; tone: Tone; facts?: string[] }
export interface Variant { body: string; hashtags: string[]; source: 'ai' | 'rules' }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[.!?;:,]+$/, '');
const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const STOP = new Set('a an and the of for to in on with my our your at by from is are was were be this that it as about into how why what new'.split(' '));

/** Up to `max` hashtags from the topic's distinctive words, in order of appearance. */
export function hashtagsFrom(topic: string, max: number): string[] {
  const words = topic.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  for (const w of words) if (w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)) seen.add(w[0].toUpperCase() + w.slice(1));
  return [...seen].slice(0, max);
}

type Tpl = (topic: string, facts: string[], short: boolean) => string;
const list = (facts: string[], bullet: string) => facts.map((f) => `${bullet} ${sentence(f)}`).join('\n');

const TEMPLATES: Record<Tone, Tpl[]> = {
  professional: [
    (t, f, s) => (f.length ? `${sentence(t)}.${s ? ' ' + f.map(sentence).join('. ') + '.' : `\n\nKey points:\n${list(f, '•')}`}` : `${sentence(t)}.`) + (s ? '' : '\n\nHappy to discuss with anyone working on similar things.'),
    (t, f, s) => `A short update on ${t}.` + (f.length ? (s ? ' ' + f.map(sentence).join('. ') + '.' : `\n\n${list(f, '–')}`) : ''),
  ],
  friendly: [
    (t, f, s) => `Hi all! Sharing a bit about ${t}.` + (f.length ? (s ? ' ' + f.map(sentence).join('. ') + '.' : `\n\n${list(f, '👉')}`) : '') + (s ? '' : '\n\nWould love to hear your thoughts.'),
    (t, f) => `Quick one about ${t}` + (f.length ? `: ${f.map(clean).join(', ')}.` : '.') + ' What do you think?',
  ],
  enthusiastic: [
    (t, f, s) => `Excited to share: ${t}!` + (f.length ? (s ? ' ' + f.map(sentence).join('. ') + '.' : `\n\n${list(f, '✅')}`) : ''),
    (t, f) => `Big news about ${t}!` + (f.length ? ` ${f.map(sentence).join('. ')}.` : '') + ' 🚀',
  ],
  reflective: [
    (t, f, s) => `I've been thinking about ${t}.` + (f.length ? (s ? ' ' + f.map(sentence).join('. ') + '.' : `\n\nA few things stood out:\n${list(f, '•')}`) : '') + (s ? '' : '\n\nCurious how others see it.'),
    (t, f) => `Some reflections on ${t}` + (f.length ? `: ${f.map(clean).join('; ')}.` : '.'),
  ],
};

export function ruleDrafts({ platform, topic, tone, facts = [] }: DraftInput): Variant[] {
  const t = clean(topic);
  const f = facts.map(clean).filter(Boolean);
  const short = platform === 'X';
  const rule = PLATFORM_RULES[platform];
  const tags = hashtagsFrom(t, Math.min(rule.maxHashtags, short ? 2 : 3));
  const seen = new Set<string>();
  return TEMPLATES[tone].map((tpl) => ({ ...fitToPlatform(platform, tpl(t, f, short), tags), source: 'rules' as const }))
    .filter((v) => !seen.has(v.body) && !!seen.add(v.body));
}

/** Numbers in `text` the user never gave us (e.g. "grew revenue 40%"). AI drafts containing any are discarded. */
export function inventedNumbers(text: string, sources: string[]): string[] {
  const allowed = new Set(sources.join(' ').match(/\d+(?:[.,]\d+)*/g) ?? []);
  return [...new Set(text.match(/\d+(?:[.,]\d+)*/g) ?? [])].filter((n) => !allowed.has(n));
}
