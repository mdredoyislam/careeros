'use client';

import { Loader2, Save, Send, Wand2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { CharCounter, useCount } from './char-counter';
import { PlatformMark } from './platform-mark';
import { PostPreview } from './post-preview';
import { parseHashtags, PLATFORM_RULES, PLATFORMS, TONES, type Platform, type Post, type Tone, type Variant } from './rules';
import { Textarea } from './textarea';
import { VariantPicker } from './variant-picker';

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

export function PlatformTabs({ value, onChange }: { value: Platform; onChange: (p: Platform) => void }) {
  return (
    <div role="tablist" aria-label="Platform" className="inline-flex w-full rounded-lg border bg-muted/50 p-1 sm:w-auto">
      {PLATFORMS.map((p) => (
        <button
          key={p}
          role="tab"
          type="button"
          aria-selected={value === p}
          onClick={() => onChange(p)}
          className={cn(
            'flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition sm:flex-none',
            value === p && 'bg-card text-foreground shadow-sm',
          )}
        >
          <PlatformMark platform={p} className="size-4 text-[9px]" /> {PLATFORM_RULES[p].label}
        </button>
      ))}
    </div>
  );
}

export function Composer({ workspaceId, author, onSaved }: { workspaceId: string; author: string; onSaved: (p: Post) => void }) {
  const [platform, setPlatform] = React.useState<Platform>('LINKEDIN');
  const [topic, setTopic] = React.useState('');
  const [tone, setTone] = React.useState<Tone>('professional');
  const [facts, setFacts] = React.useState('');
  const [body, setBody] = React.useState('');
  const [tagText, setTagText] = React.useState('');
  const [variants, setVariants] = React.useState<{ list: Variant[]; source: 'ai' | 'rules' } | null>(null);
  const [picked, setPicked] = React.useState<number | null>(null);
  const [source, setSource] = React.useState<'ai' | 'rules' | 'manual'>('manual');
  const [busy, setBusy] = React.useState<'draft' | 'save' | 'submit' | null>(null);
  const hashtags = parseHashtags(tagText);
  const { over, tagsOver, maxTags } = useCount(platform, body, hashtags);

  async function draft() {
    if (topic.trim().length < 3) return toast.error('Describe the topic in a few words first');
    setBusy('draft');
    try {
      const r = await api<{ variants: Variant[]; source: 'ai' | 'rules' }>(`/workspaces/${workspaceId}/posts/draft`, {
        method: 'POST', body: { platform, topic, tone, facts: facts.split('\n').map((f) => f.trim()).filter(Boolean) },
      });
      setVariants({ list: r.variants, source: r.source });
      setPicked(null);
    } catch (e) { fail(e); } finally { setBusy(null); }
  }

  function pick(v: Variant, i: number) {
    setBody(v.body);
    setTagText(v.hashtags.join(' '));
    setPicked(i);
    setSource(v.source);
  }

  async function save(submit: boolean) {
    setBusy(submit ? 'submit' : 'save');
    try {
      let post = await api<Post>(`/workspaces/${workspaceId}/posts`, { method: 'POST', body: { platform, body, hashtags, source } });
      if (submit) post = await api<Post>(`/workspaces/${workspaceId}/posts/${post.id}/submit`, { method: 'POST' });
      toast.success(submit ? 'Sent for approval' : 'Draft saved');
      setBody(''); setTagText(''); setVariants(null); setPicked(null); setSource('manual');
      onSaved(post);
    } catch (e) { fail(e); } finally { setBusy(null); }
  }

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <Card className="min-w-0">
        <CardHeader className="gap-3">
          <CardTitle>Compose</CardTitle>
          <PlatformTabs value={platform} onChange={(p) => { setPlatform(p); setVariants(null); setPicked(null); }} />
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset className="space-y-3 rounded-lg border border-dashed p-3 sm:p-4">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Draft for me</legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
              <div className="space-y-1.5">
                <Label htmlFor="c-topic">Topic</Label>
                <Input id="c-topic" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} placeholder="e.g. Finishing my AWS certification" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-tone">Tone</Label>
                <Select id="c-tone" value={tone} onChange={(e) => setTone(e.target.value as Tone)} className="w-full">
                  {TONES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-facts">Facts to include <span className="font-normal text-muted-foreground">(one per line, optional)</span></Label>
              <Textarea id="c-facts" rows={2} value={facts} onChange={(e) => setFacts(e.target.value)} placeholder={'Passed the Solutions Architect exam\nStudied 6 weeks alongside work'} />
              <p className="text-xs text-muted-foreground">Drafts only use what you write here, so nothing is made up.</p>
            </div>
            <Button type="button" variant="secondary" onClick={draft} disabled={busy !== null} className="w-full sm:w-auto">
              {busy === 'draft' ? <Loader2 className="animate-spin" /> : <Wand2 />} Generate variants
            </Button>
            {variants && <VariantPicker platform={platform} variants={variants.list} source={variants.source} onPick={pick} picked={picked} />}
          </fieldset>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="c-body">Post</Label>
              <CharCounter platform={platform} body={body} hashtags={hashtags} />
            </div>
            <Textarea id="c-body" rows={7} value={body} aria-invalid={over} onChange={(e) => { setBody(e.target.value); if (source !== 'manual' && picked !== null) setPicked(null); }} placeholder="Write your post, or pick a variant above." />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-tags">Hashtags <span className="font-normal text-muted-foreground">(up to {maxTags})</span></Label>
            <Input id="c-tags" value={tagText} aria-invalid={tagsOver} onChange={(e) => setTagText(e.target.value)} placeholder="career cloud aws" />
            {tagsOver && <p className="text-xs text-destructive">{PLATFORM_RULES[platform].label} allows at most {maxTags} hashtags.</p>}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => save(false)} disabled={!body.trim() || over || tagsOver || busy !== null}><Save /> Save draft</Button>
            <Button onClick={() => save(true)} disabled={!body.trim() || over || tagsOver || busy !== null}><Send /> Submit for approval</Button>
          </div>
        </CardContent>
      </Card>

      <div className="min-w-0 space-y-2 lg:sticky lg:top-20 lg:self-start">
        <p className="text-xs font-medium text-muted-foreground">Preview · {PLATFORM_RULES[platform].label}</p>
        <PostPreview platform={platform} body={body} hashtags={hashtags} author={author} />
      </div>
    </div>
  );
}
