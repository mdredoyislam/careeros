// Upgrade-decision email. Pure; every user value goes through esc().
import { esc, type Rendered } from '../mail/templates';

export function upgradeDecision(p: { name: string; workspace: string; approved: boolean; url: string }): Rendered {
  const verdict = p.approved ? 'approved' : 'declined';
  const line = p.approved
    ? `Your request to upgrade <strong>${esc(p.workspace)}</strong> to Pro was approved. Pro limits apply now.`
    : `Your request to upgrade <strong>${esc(p.workspace)}</strong> to Pro was declined. Your workspace stays on Free; you can send a new request any time.`;
  return {
    subject: `Your Pro upgrade for ${p.workspace} was ${verdict}`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px;letter-spacing:-0.01em">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">Upgrade ${verdict}</h1>
<p style="margin:0;font-size:14px;line-height:1.6;color:#3f3f46">Hi ${esc(p.name.split(' ')[0])}, ${line}</p></td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(p.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">View billing</a></td></tr>
</table></td></tr></table></body></html>`,
    text: `Hi ${p.name},\n\nYour request to upgrade ${p.workspace} to Pro was ${verdict}.\n\nView billing: ${p.url}`,
  };
}

function card(heading: string, body: string, cta: string, url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px;letter-spacing:-0.01em">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(heading)}</h1>
<p style="margin:0;font-size:14px;line-height:1.6;color:#3f3f46">${body}</p></td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${esc(cta)}</a></td></tr>
</table></td></tr></table></body></html>`;
}

/** Plan moved because of a Stripe subscription change (paid, cancelled, or payment gave up). */
export function subscriptionChanged(p: { name: string; workspace: string; upgraded: boolean; url: string }): Rendered {
  const first = esc(p.name.split(' ')[0]);
  const line = p.upgraded
    ? `your payment went through and <strong>${esc(p.workspace)}</strong> is now on Pro. Pro limits apply now.`
    : `the subscription for <strong>${esc(p.workspace)}</strong> has ended, so the workspace is back on Free. Nothing was deleted; Free limits apply from now on.`;
  return {
    subject: p.upgraded ? `${p.workspace} is now on Pro` : `${p.workspace} moved to Free`,
    html: card(p.upgraded ? 'Welcome to Pro' : 'Your subscription ended', `Hi ${first}, ${line}`, 'View billing', p.url),
    text: p.upgraded
      ? `Hi ${p.name},\n\n${p.workspace} is now on Pro.\n\nView billing: ${p.url}`
      : `Hi ${p.name},\n\nThe subscription for ${p.workspace} ended and the workspace moved to Free.\n\nView billing: ${p.url}`,
  };
}

/** Card declined on renewal. Stripe keeps retrying; the workspace keeps Pro meanwhile (past_due). */
export function paymentFailed(p: { name: string; workspace: string; url: string }): Rendered {
  return {
    subject: `Payment failed for ${p.workspace}`,
    html: card('We couldn’t charge your card', `Hi ${esc(p.name.split(' ')[0])}, the latest payment for <strong>${esc(p.workspace)}</strong> failed. Pro stays on while we retry; update your card in the billing portal to avoid moving to Free.`, 'Update payment method', p.url),
    text: `Hi ${p.name},\n\nThe latest payment for ${p.workspace} failed. Update your card to keep Pro: ${p.url}`,
  };
}
