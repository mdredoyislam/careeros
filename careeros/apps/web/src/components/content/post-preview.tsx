import { Globe, Heart, MessageCircle, Repeat2, Share2, ThumbsUp } from 'lucide-react';
import { Avatar } from '@/components/ui/overlays';
import { cn } from '@/lib/utils';
import { normalizeHashtag, type Platform } from './rules';

function Body({ body, hashtags, tagClass }: { body: string; hashtags: string[]; tagClass: string }) {
  const tags = hashtags.map(normalizeHashtag).filter(Boolean);
  return (
    <div className="text-[14px] leading-relaxed break-words whitespace-pre-wrap">
      {body.trim() || <span className="text-muted-foreground">Your post will appear here.</span>}
      {tags.length > 0 && <p className={cn('mt-3', tagClass)}>{tags.map((t) => `#${t}`).join(' ')}</p>}
    </div>
  );
}

/** Approximates how the post will look on each network. Purely visual. */
export function PostPreview({ platform, body, hashtags, author }: { platform: Platform; body: string; hashtags: string[]; author: string }) {
  const handle = '@' + (author.toLowerCase().replace(/[^a-z0-9]/g, '') || 'you');
  if (platform === 'X') {
    return (
      <div data-testid="preview-X" className="rounded-xl border bg-card p-4">
        <div className="flex gap-3">
          <Avatar name={author} className="size-10" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm"><span className="font-bold">{author}</span> <span className="text-muted-foreground">{handle} · now</span></p>
            <div className="mt-1"><Body body={body} hashtags={hashtags} tagClass="text-[#1d9bf0]" /></div>
            <div className="mt-3 flex max-w-xs justify-between text-muted-foreground [&_svg]:size-4">
              <MessageCircle /><Repeat2 /><Heart /><Share2 />
            </div>
          </div>
        </div>
      </div>
    );
  }
  const li = platform === 'LINKEDIN';
  return (
    <div data-testid={`preview-${platform}`} className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-3 px-4 pt-4">
        <Avatar name={author} className="size-10" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{author}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">{li ? 'Open to work · ' : ''}Now · <Globe className="size-3" /></p>
        </div>
      </div>
      <div className="px-4 py-3"><Body body={body} hashtags={hashtags} tagClass={li ? 'font-semibold text-[#0a66c2] dark:text-[#71b7fb]' : 'text-[#1877f2] dark:text-[#4599ff]'} /></div>
      <div className="flex justify-around border-t px-2 py-1.5 text-xs font-medium text-muted-foreground [&_svg]:size-4">
        <span className="flex items-center gap-1.5 py-1"><ThumbsUp /> Like</span>
        <span className="flex items-center gap-1.5 py-1"><MessageCircle /> Comment</span>
        <span className="flex items-center gap-1.5 py-1">{li ? <Repeat2 /> : <Share2 />} {li ? 'Repost' : 'Share'}</span>
      </div>
    </div>
  );
}
