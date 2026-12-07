'use client';

import { Check, Copy, Loader2, Smartphone } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

export interface BkashInfo { number: string | null; priceBdt: number; type: string }

// Mirrors the API's BkashDto, so typos show before submit.
export const normalizePayer = (v: string) => v.replace(/[\s-]/g, '').replace(/^\+?88(?=01)/, '');
export const PAYER_RE = /^01[3-9]\d{8}$/;
export const TRX_RE = /^[A-Z0-9]{8,12}$/;

export const formatBdt = (n: number) => `৳${n.toLocaleString('en-US')}`;

/** The Send Money steps, numbered, so they can be shown on the pricing page as well as billing. */
export function BkashSteps({ info }: { info: BkashInfo }) {
  const [copied, setCopied] = React.useState(false);
  async function copy() {
    if (!info.number) return;
    try { await navigator.clipboard.writeText(info.number); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked: the number is visible anyway */ }
  }
  return (
    <ol className="space-y-2 text-sm">
      <li className="flex gap-2"><span className="tabular text-muted-foreground">1.</span><span>Open bKash and choose <span className="font-medium">Send Money</span>.</span></li>
      <li className="flex flex-wrap items-center gap-2">
        <span className="tabular text-muted-foreground">2.</span>
        <span>Send {formatBdt(info.priceBdt)} to</span>
        <span className="rounded-md bg-muted px-2 py-0.5 font-mono font-semibold tabular" data-testid="bkash-number">{info.number}</span>
        <Badge tone="outline">{info.type}</Badge>
        <Button type="button" size="sm" variant="ghost" onClick={copy} aria-label="Copy bKash number">{copied ? <Check /> : <Copy />}</Button>
      </li>
      <li className="flex gap-2"><span className="tabular text-muted-foreground">3.</span><span>Copy the <span className="font-medium">Transaction ID (TrxID)</span> from the confirmation SMS.</span></li>
      <li className="flex gap-2"><span className="tabular text-muted-foreground">4.</span><span>Enter it below. Pro turns on once the payment is verified, usually within a few hours.</span></li>
    </ol>
  );
}

export function BkashCard({ workspaceId, info, canPay, pending, onSubmitted }: {
  workspaceId: string; info: BkashInfo; canPay: boolean; pending: boolean; onSubmitted: () => void;
}) {
  const [payer, setPayer] = React.useState('');
  const [trx, setTrx] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  if (!info.number) return null;
  const payerOk = PAYER_RE.test(normalizePayer(payer));
  const trxOk = TRX_RE.test(trx.trim().toUpperCase());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!payerOk) return toast.error('Enter the bKash number you paid from, e.g. 01711000000');
    if (!trxOk) return toast.error('The Transaction ID is 8 to 12 letters and digits, from the bKash SMS');
    setBusy(true);
    try {
      await api(`/workspaces/${workspaceId}/billing/bkash`, { method: 'POST', body: { payerNumber: normalizePayer(payer), trxId: trx.trim().toUpperCase() } });
      toast.success('Payment submitted. Pro turns on once it is verified.');
      setPayer(''); setTrx('');
      onSubmitted();
    } catch (err) { toast.error(err instanceof ApiError ? err.message : 'Could not submit'); } finally { setBusy(false); }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Smartphone className="size-4 text-primary" aria-hidden />
          <CardTitle>Pay with bKash</CardTitle>
          <Badge tone="brand">{formatBdt(info.priceBdt)} / month</Badge>
        </div>
        <CardDescription>Pay from any bKash account, then send us the Transaction ID.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <BkashSteps info={info} />
        {pending ? (
          <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">A request is already waiting for review. Withdraw it first to submit a different payment.</p>
        ) : canPay ? (
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="bk-payer">Paid from (bKash number)</Label>
              <Input id="bk-payer" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={payer} onChange={(e) => setPayer(e.target.value)} maxLength={16} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bk-trx">Transaction ID</Label>
              <Input id="bk-trx" placeholder="e.g. 9BG4K7XQ2M" value={trx} onChange={(e) => setTrx(e.target.value.toUpperCase())} maxLength={12} className="font-mono uppercase" />
            </div>
            <Button type="submit" disabled={busy || !payer || !trx}>{busy && <Loader2 className="animate-spin" />} Submit payment</Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">Only the workspace owner can submit a payment.</p>
        )}
      </CardContent>
    </Card>
  );
}
