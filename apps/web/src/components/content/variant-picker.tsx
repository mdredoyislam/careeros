'use client';

import { Check, Sparkles, Wand2 } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { compose, countChars, type Platform, type Variant } from './rules';

export function VariantPicker({ platform, variants, source, onPick, picked }: { platform: Platform; variants: Variant[]; source: 'ai' | 'rules'; onPick: (v: Variant, i: number) => void; picked: number | null }) {
  if (!variants.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {source === 'ai' ? <Sparkles className="size-3.5 text-primary" /> : <Wand2 className="size-3.5" />}
        {source === 'ai' ? 'AI drafts from your topic and facts only. Check them before you save.' : 'Template drafts (AI is off for this plan or unavailable).'}
      </div>
      <div role="radiogroup" aria-label="Draft variants" className="grid gap-2">
        {variants.map((v, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={picked === i}
            onClick={() => onPick(v, i)}
            className={cn(
              'group relative rounded-lg border bg-card p-3 text-left text-sm transition hover:border-primary/50 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
              picked === i && 'border-primary ring-1 ring-primary/40',
            )}
          >
            <div className="mb-1.5 flex items-center gap-2">
              <Badge tone={source === 'ai' ? 'brand' : 'default'}>Variant {i + 1}</Badge>
              <span className="text-xs text-muted-foreground tabular">{countChars(platform, compose(v.body, v.hashtags))} chars</span>
              {picked === i && <Check className="ml-auto size-4 text-primary" />}
            </div>
            <p className="line-clamp-4 break-words whitespace-pre-wrap text-muted-foreground group-aria-checked:text-foreground">{v.body}</p>
            {v.hashtags.length > 0 && <p className="mt-1 truncate text-xs text-primary">{v.hashtags.map((t) => `#${t}`).join(' ')}</p>}
          </button>
        ))}
      </div>
    </div>
  );
}
