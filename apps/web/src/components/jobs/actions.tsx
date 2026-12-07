'use client';

import { Bot, Check, ExternalLink, Loader2, RotateCcw, Send, Undo2, X } from 'lucide-react';
import * as React from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/overlays';
import { Badge, Label } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { fail, Textarea } from './import-dialog';
import { AUTO_APPLY_SITES, autoApplySupported, handLink, moveLabel, safeHref, STATUS_META, SUBMIT_META, type AppStatus, type SubmitState } from './model';

export async function transition(workspaceId: string, id: string, to: AppStatus, note?: string, autoSubmit?: boolean) {
  return api(`/workspaces/${workspaceId}/applications/${id}/transition`, { method: 'POST', body: { to, ...(note ? { note } : {}), ...(autoSubmit ? { autoSubmit: true } : {}) } });
}

/** Asks for the reason when rejecting; the API requires it so the author knows what to fix. */
export function RejectDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: (note: string) => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      await onConfirm(String(new FormData(e.currentTarget).get('note') ?? '').trim());
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Send back for changes" description="The application returns to draft with your note on its timeline.">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="reject-note">What should change?</Label>
            <Textarea id="reject-note" name="note" required maxLength={2000} rows={4} autoFocus placeholder="e.g. Lead with the design-system work; it matches their main ask." />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={busy}><Undo2 /> Send back</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ICON: Partial<Record<AppStatus, typeof Check>> = { PENDING_APPROVAL: Send, APPROVED: Check, SUBMITTED: Check, DRAFT: Undo2, WITHDRAWN: X };
// One primary action per state; everything else is secondary so the next step is obvious.
const PRIMARY: AppStatus[] = ['PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'INTERVIEW', 'OFFER'];

/**
 * Buttons for exactly the moves the API says this user can make (`nextStatuses`). From APPROVED the user opens the job
 * site and applies themselves, unless an approver ticked "Apply for me" (`offerAutoSubmit`) on a supported site.
 */
/** Whether this workspace has a signed-in mailbox the agent can send applications from. */
export function useMailboxConnected(workspaceId: string, enabled = true) {
  const { data } = useSWR<{ platform: string; status: string }[]>(enabled ? `/workspaces/${workspaceId}/connections` : null);
  return !!data?.some((c) => c.platform === 'EMAIL' && c.status === 'CONNECTED');
}

export function TransitionButtons({ workspaceId, id, status, next, jobUrl, onDone, beforeRequest, offerAutoSubmit, autoSubmitDefault, emailTo }: {
  workspaceId: string; id: string; status: AppStatus; next: AppStatus[]; jobUrl?: string | null; onDone: () => void;
  beforeRequest?: () => Promise<boolean>;
  /** Show "Apply for me" next to Approve (approvers only, supported sites only). */
  offerAutoSubmit?: boolean;
  /** Pre-ticked, e.g. when the search already has auto-apply on. */
  autoSubmitDefault?: boolean;
  /** Set when the agent would apply by emailing this address instead of filling in a form. */
  emailTo?: string | null;
}) {
  const [busy, setBusy] = React.useState<AppStatus | null>(null);
  const [rejecting, setRejecting] = React.useState(false);
  const [autoSubmit, setAutoSubmit] = React.useState(!!autoSubmitDefault);
  const href = safeHref(jobUrl);
  const showAuto = !!offerAutoSubmit && status === 'PENDING_APPROVAL' && next.includes('APPROVED');

  async function go(to: AppStatus, note?: string) {
    if (to === 'WITHDRAWN' && !confirm('Withdraw this application? This can’t be undone.')) return;
    if (to === 'PENDING_APPROVAL' && beforeRequest && !(await beforeRequest())) return;
    setBusy(to);
    try {
      const auto = to === 'APPROVED' && showAuto && autoSubmit;
      await transition(workspaceId, id, to, note, auto);
      toast.success(to === 'PENDING_APPROVAL' ? 'Sent for approval' : auto ? 'Approved. The agent will apply for you.' : `Moved to ${STATUS_META[to].label.toLowerCase()}`);
      onDone();
    } catch (e) {
      fail(e);
      throw e;
    } finally {
      setBusy(null);
    }
  }

  if (!next.length && !(status === 'APPROVED' && href)) return null;
  const primaryTo = next.find((s) => PRIMARY.includes(s));
  return (
    <div className="flex flex-wrap gap-2">
      {status === 'APPROVED' && href && (
        <Button asChild variant={next.includes('SUBMITTED') ? 'outline' : 'default'}>
          <a href={href} target="_blank" rel="noopener noreferrer"><ExternalLink /> Open job &amp; apply</a>
        </Button>
      )}
      {next.map((to) => {
        const isReject = status === 'PENDING_APPROVAL' && to === 'DRAFT';
        const Icon = ICON[to];
        return (
          <Button
            key={to}
            variant={to === primaryTo ? 'default' : isReject ? 'outline' : to === 'WITHDRAWN' ? 'ghost' : 'outline'}
            className={isReject ? 'text-destructive hover:text-destructive' : undefined}
            disabled={!!busy}
            onClick={() => (isReject ? setRejecting(true) : go(to).catch(() => undefined))}
          >
            {Icon && <Icon />} {moveLabel(status, to)}
          </Button>
        );
      })}
      {showAuto && (
        <label className="flex basis-full items-start gap-2 text-sm">
          <input type="checkbox" checked={autoSubmit} onChange={(e) => setAutoSubmit(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
          <span><span className="font-medium">Apply for me</span>
            <span className="block text-xs text-muted-foreground">{emailTo
              ? <>After approving, the agent emails this cover letter and the CV as a PDF to {emailTo} from your connected email.</>
              : <>After approving, the agent fills in the job site&apos;s form with this CV and cover letter and submits it. It stops and asks you if the form has questions your CV doesn&apos;t answer or shows a CAPTCHA.</>}</span></span>
        </label>
      )}
      <RejectDialog open={rejecting} onOpenChange={setRejecting} onConfirm={(note) => go('DRAFT', note)} />
    </div>
  );
}

/** Where the agent is with applying, and what the person can do about it. */
export function SubmitPanel({ workspaceId, id, status, state, message, proof, jobUrl, emailTo, canManage, onChanged }: {
  workspaceId: string; id: string; status: AppStatus; state: SubmitState | null | undefined; message?: string | null; proof?: string | null;
  jobUrl?: string | null;
  /** The ad's CV address, when the agent would apply by email from the connected mailbox. */
  emailTo?: string | null;
  canManage: boolean; onChanged: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const supported = autoApplySupported(jobUrl) || !!emailTo;
  const base = `/workspaces/${workspaceId}/applications/${id}/auto-submit`;
  async function call(path: string, ok: string) {
    setBusy(true);
    try {
      await api(path, { method: 'POST' });
      toast.success(ok);
      onChanged();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  if (!state && !(status === 'APPROVED' && canManage && supported)) return null;
  const hand = handLink(message, jobUrl);
  return (
    <div className="space-y-2 rounded-lg border p-3" data-testid="submit-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Bot className="size-4 text-primary" aria-hidden />
        <span className="text-sm font-medium">Auto-apply</span>
        {state ? <Badge tone={SUBMIT_META[state].tone}>{state === 'RUNNING' && <Loader2 className="size-3 animate-spin" aria-hidden />}{SUBMIT_META[state].label}</Badge> : <Badge tone="outline">Off</Badge>}
      </div>
      {state === 'QUEUED' && <p className="text-sm text-muted-foreground">Waiting its turn. The agent applies to one job at a time.</p>}
      {state === 'RUNNING' && <p className="text-sm text-muted-foreground">{emailTo && !autoApplySupported(jobUrl) ? 'The agent is emailing your application now.' : 'The agent is filling in the form on the job site now.'}</p>}
      {(state === 'NEEDS_USER' || state === 'FAILED') && message && <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{message}</p>}
      {state === 'DONE' && (
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">{message ?? 'The job site confirmed the application.'}</p>
          {proof && <pre className="max-h-32 overflow-auto rounded bg-muted/60 p-2 text-xs break-words whitespace-pre-wrap" aria-label="Confirmation">{proof}</pre>}
        </div>
      )}
      {!state && <p className="text-sm text-muted-foreground">{autoApplySupported(jobUrl)
        ? <>This job is on a site the agent supports ({AUTO_APPLY_SITES.join(', ')}). It can apply for you.</>
        : <>The ad takes CVs by email. The agent can send your cover letter and CV (PDF) to {emailTo} from your connected email.</>}</p>}
      <div className="flex flex-wrap gap-2">
        {(state === 'NEEDS_USER' || state === 'FAILED') && hand && <Button asChild size="sm" variant="outline"><a href={hand} target="_blank" rel="noopener noreferrer"><ExternalLink /> Apply by hand</a></Button>}
        {canManage && status === 'APPROVED' && (state === 'NEEDS_USER' || state === 'FAILED') && supported && <Button size="sm" disabled={busy} onClick={() => call(base, 'Queued again')}><RotateCcw /> Retry</Button>}
        {canManage && status === 'APPROVED' && !state && supported && <Button size="sm" disabled={busy} onClick={() => call(base, 'The agent will apply for you')}><Bot /> Apply for me</Button>}
        {canManage && state === 'QUEUED' && <Button size="sm" variant="outline" disabled={busy} onClick={() => call(`${base}/cancel`, 'Auto-apply cancelled')}><X /> Cancel</Button>}
      </div>
    </div>
  );
}
