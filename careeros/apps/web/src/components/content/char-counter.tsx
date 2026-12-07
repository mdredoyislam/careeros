import { cn } from '@/lib/utils';
import { compose, countChars, normalizeHashtag, PLATFORM_RULES, type Platform } from './rules';

export function useCount(platform: Platform, body: string, hashtags: string[]) {
  const rule = PLATFORM_RULES[platform];
  const n = countChars(platform, compose(body, hashtags));
  const tags = hashtags.map(normalizeHashtag).filter(Boolean).length;
  return { n, max: rule.maxChars, over: n > rule.maxChars, tagsOver: tags > rule.maxHashtags, tags, maxTags: rule.maxHashtags };
}

/** Live counter with a ring that fills toward the platform limit. */
export function CharCounter({ platform, body, hashtags }: { platform: Platform; body: string; hashtags: string[] }) {
  const { n, max, over } = useCount(platform, body, hashtags);
  const pct = Math.min(1, n / max);
  const near = !over && pct >= 0.9;
  const r = 8;
  const c = 2 * Math.PI * r;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs tabular', over ? 'text-destructive' : near ? 'text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning' : 'text-muted-foreground')} aria-live="polite">
      <svg viewBox="0 0 20 20" className="size-4 -rotate-90" aria-hidden>
        <circle cx="10" cy="10" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2.5" />
        <circle cx="10" cy="10" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} strokeLinecap="round" />
      </svg>
      <span data-testid="char-count">{n.toLocaleString('en-US')} / {max.toLocaleString('en-US')}</span>
    </span>
  );
}
