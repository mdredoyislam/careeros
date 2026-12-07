'use client';

import { can as canRole, type Role } from '@careeros/shared';
import { Ban, CalendarClock, Check, CheckCheck, Copy, ExternalLink, Pencil, Send, Undo2, Zap } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Badge, Input, Label, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { CharCounter, useCount } from './char-counter';
import { PlatformMark } from './platform-mark';
import { AUTO_PUBLISH, canAutoPublish, canDo, compose, fmtWhen, parseHashtags, PLATFORM_RULES, publishConnections, safeHttps, STATUS_META, toLocalInput, type ConnectionBrief, type Post } from './rules';
import { Textarea } from './textarea';
import { Timeline } from './timeline';

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

/** Detail, edit, approval, scheduling and timeline for one post. */
export function PostDialog({ workspaceId, postId, role, onOpenChange, onChanged }: { workspaceId: string; postId: string | null; role?: Role; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const url = `/workspaces/${workspaceId}/posts/${postId}`;
  const { data: post, mutate } = useSWR<Post>(postId ? url : null);
  const [editing, setEditing] = React.useState(false);
  const [body, setBody] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [when, setWhen] = React.useState('');
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [auto, setAuto] = React.useState(false);
  const [connectionId, setConnectionId] = React.useState('');
  const [publishedUrl, setPublishedUrl] = React.useState('');
  const isApprover = canRole(role, 'content.approve');
  const showAuto = isApprover && !!post && canAutoPublish(post.platform) && canDo(role, post.status, 'schedule');
  const { data: connections } = useSWR<ConnectionBrief[]>(showAuto ? `/workspaces/${workspaceId}/connections` : null);
  const accounts = React.useMemo(() => (post ? publishConnections(post.platform, connections) : []), [post, connections]);
  const network = post ? PLATFORM_RULES[post.platform].label : '';
  const ap = post ? AUTO_PUBLISH[post.platform] : null;

  React.useEffect(() => {
    if (!post) return;
    setBody(post.body); setTags(post.hashtags.join(' ')); setNote('');
    setWhen(toLocalInput(post.scheduledFor ? new Date(post.scheduledFor) : new Date(Date.now() + 3_600_000)));
    setAuto(!!post.autoPublish); setConnectionId(post.connectionId ?? ''); setPublishedUrl('');
  }, [post]);
  // Default to the first usable account once connections load.
  React.useEffect(() => {
    if (!connectionId) { const first = accounts.find((c) => !c.problem); if (first) setConnectionId(first.id); }
  }, [accounts, connectionId]);
  React.useEffect(() => { if (!postId) setEditing(false); }, [postId]);

  const hashtags = parseHashtags(tags);
  const { over, tagsOver } = useCount(post?.platform ?? 'LINKEDIN', body, hashtags);

  async function act(path: string, payload?: unknown, msg?: string) {
    setBusy(true);
    try {
      const p = await api<Post>(`${url}${path}`, { method: path ? 'POST' : 'PATCH', body: payload });
      await mutate(p, { revalidate: false });
      onChanged();
      setEditing(false);
      if (msg) toast.success(msg);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  const can = (a: Parameters<typeof canDo>[2]) => !!post && canDo(role, post.status, a);

  return (
    <Dialog open={!!postId} onOpenChange={onOpenChange}>
      <DialogContent title="Post" description={post ? `${PLATFORM_RULES[post.platform].label} · by ${post.createdBy.name}` : undefined} className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
        {!post ? <Skeleton className="h-40" /> : (
          <div className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <PlatformMark platform={post.platform} />
              <Badge tone={STATUS_META[post.status].tone}>{STATUS_META[post.status].label}</Badge>
              {post.scheduledFor && ['SCHEDULED', 'READY'].includes(post.status) && <span className="text-xs text-muted-foreground">{fmtWhen(post.scheduledFor)}</span>}
              {post.status === 'SCHEDULED' && post.autoPublish && <Badge tone="brand"><Zap className="size-3" /> Auto-publish</Badge>}
              <Badge tone="outline">{post.source}</Badge>
            </div>

            {post.status === 'READY' && (
              <div className="rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
                <p className="font-medium">This post is due. CareerOS has not published it.</p>
                <p className="text-muted-foreground">Copy the text and post it on {PLATFORM_RULES[post.platform].label} yourself.</p>
                <Button size="sm" variant="outline" className="mt-2" onClick={() => navigator.clipboard.writeText(compose(post.body, post.hashtags)).then(() => toast.success('Copied'))}>
                  <Copy /> Copy text
                </Button>
              </div>
            )}
            {post.status === 'PUBLISHED' && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="published-banner">
                <p className="font-medium">Published{post.publishedAt ? ` ${fmtWhen(post.publishedAt)}` : ''}.</p>
                {safeHttps(post.externalUrl)
                  ? <a href={safeHttps(post.externalUrl)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 break-all text-primary underline-offset-4 hover:underline">View on {PLATFORM_RULES[post.platform].label} <ExternalLink className="size-3.5 shrink-0" /></a>
                  : <p className="text-muted-foreground">No link was recorded.</p>}
              </div>
            )}
            {post.error && <p className="rounded-lg bg-destructive/10 p-3 text-sm break-words text-destructive">{post.error}</p>}

            {can('markPublished') && !editing && (
              <div className="space-y-2 rounded-lg border p-3">
                <Label htmlFor="pd-url">Posted it? <span className="font-normal text-muted-foreground">Link (optional)</span></Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input id="pd-url" type="url" inputMode="url" placeholder="https://www.linkedin.com/feed/update/…" value={publishedUrl} onChange={(e) => setPublishedUrl(e.target.value)} aria-invalid={!!publishedUrl && !safeHttps(publishedUrl)} />
                  <Button size="sm" className="h-9" disabled={busy || (!!publishedUrl && !safeHttps(publishedUrl))} onClick={() => act('/mark-published', publishedUrl ? { externalUrl: publishedUrl.trim() } : {}, 'Marked as published')}><CheckCheck /> Mark published</Button>
                </div>
              </div>
            )}

            {editing ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between"><Label htmlFor="pd-body">Post</Label><CharCounter platform={post.platform} body={body} hashtags={hashtags} /></div>
                <Textarea id="pd-body" rows={7} value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={over} />
                <Label htmlFor="pd-tags">Hashtags</Label>
                <Input id="pd-tags" value={tags} onChange={(e) => setTags(e.target.value)} aria-invalid={tagsOver} />
                {post.status !== 'DRAFT' && <p className="text-xs text-muted-foreground">Saving moves this post back to draft. It will need approval again.</p>}
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
                  <Button disabled={busy || over || tagsOver || !body.trim()} onClick={() => act('', { body, hashtags }, 'Saved')}>Save</Button>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap">{compose(post.body, post.hashtags)}</div>
            )}

            {!editing && (
              <div className="flex flex-wrap gap-2">
                {can('edit') && <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
                {can('submit') && <Button size="sm" disabled={busy} onClick={() => act('/submit', undefined, 'Sent for approval')}><Send /> Submit for approval</Button>}
                {can('cancel') && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => act('/cancel', {}, 'Cancelled')}><Ban /> {post.status === 'SCHEDULED' ? 'Cancel schedule' : 'Cancel'}</Button>}
              </div>
            )}

            {can('approve') && !editing && (
              <div className="space-y-2 rounded-lg border p-3">
                <Label htmlFor="pd-note">Review note <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="pd-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="What should change?" />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => act('/reject', { note: note || undefined }, 'Sent back to draft')}><Undo2 /> Request changes</Button>
                  <Button size="sm" disabled={busy} onClick={() => act('/approve', { note: note || undefined }, 'Approved')}><Check /> Approve</Button>
                </div>
              </div>
            )}

            {can('schedule') && !editing && (
              <div className="space-y-2 rounded-lg border p-3">
                <Label htmlFor="pd-when">{post.status === 'SCHEDULED' ? 'Reschedule' : 'Schedule'}</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input id="pd-when" type="datetime-local" value={when} min={toLocalInput(new Date(Date.now() + 60_000))} onChange={(e) => setWhen(e.target.value)} />
                  <Button size="sm" className="h-9" disabled={busy || !when || (auto && !connectionId)} onClick={() => act('/schedule', { scheduledFor: new Date(when).toISOString(), ...(auto ? { autoPublish: true, connectionId } : {}) }, auto ? 'Scheduled to auto-publish' : 'Scheduled')}><CalendarClock /> {post.status === 'SCHEDULED' ? 'Reschedule' : 'Schedule'}</Button>
                </div>
                {showAuto && ap && (
                  <div className="space-y-2 rounded-md bg-muted/40 p-3" data-testid="auto-publish">
                    <label className="flex cursor-pointer items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">Publish automatically on {network}</span>
                        <span className="block text-xs text-muted-foreground">Off unless you turn it on. Your approval covers this exact text; editing it turns this off.</span>
                      </span>
                      <button type="button" role="switch" aria-checked={auto} aria-label={`Publish automatically on ${network}`} disabled={!accounts.some((c) => !c.problem)} onClick={() => setAuto(!auto)}
                        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 ${auto ? 'bg-primary' : 'bg-input'}`}>
                        <span className={`inline-block size-4 rounded-full bg-background shadow transition ${auto ? 'translate-x-4' : 'translate-x-0.5'}`} />
                      </button>
                    </label>
                    {connections && !accounts.length && <p className="text-xs text-muted-foreground">{ap.connect} on the Profiles page to publish automatically.</p>}
                    {auto && accounts.length > 0 && (
                      <Select aria-label={ap.account} value={connectionId} onChange={(e) => setConnectionId(e.target.value)} className="w-full min-w-0">
                        {accounts.map((c) => <option key={c.id} value={c.id} disabled={!!c.problem}>{c.label}{c.problem ? ` (${c.problem})` : ''}</option>)}
                      </Select>
                    )}
                  </div>
                )}
                <p className="text-xs text-muted-foreground" data-testid="schedule-note">
                  {auto
                    ? `At that time CareerOS posts this publicly on ${network}${post.platform === 'FACEBOOK' ? ' as the Page' : ''}, only because you turned this on, and emails you the link. If that fails, it’s marked ready for you to post by hand.`
                    : 'When it’s due we mark it ready and email the approver the text to post. Nothing is posted automatically.'}
                </p>
              </div>
            )}

            <div className="space-y-3">
              <p className="text-sm font-medium">Timeline</p>
              <Timeline events={post.events ?? []} />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
