import { cn } from '@/lib/utils';
import type { Platform } from './rules';

const STYLE: Record<Platform, { bg: string; glyph: string }> = {
  LINKEDIN: { bg: 'bg-[#0a66c2] text-white', glyph: 'in' },
  X: { bg: 'bg-black text-white ring-1 ring-white/15', glyph: '𝕏' },
  FACEBOOK: { bg: 'bg-[#1877f2] text-white', glyph: 'f' },
};

/** Small brand-coloured square standing in for the network logo. */
export function PlatformMark({ platform, className }: { platform: Platform; className?: string }) {
  const s = STYLE[platform];
  return (
    <span aria-hidden className={cn('inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] text-[11px] leading-none font-bold', s.bg, className)}>
      {s.glyph}
    </span>
  );
}
