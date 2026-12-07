import { esc, type Rendered } from '../mail/templates';

/** Sent when a run found something. It never says "applied": drafts wait for a human. */
export function runSummary(p: { name: string; workspace: string; search: string; leads: number; drafts: number; url: string; pending?: number }): Rendered {
  const draftLine = p.drafts && p.pending
    ? `${p.drafts} application${p.drafts === 1 ? '' : 's'} drafted, ${p.pending} waiting for approval. Nothing is submitted until an admin approves each one.`
    : p.drafts
    ? `${p.drafts} draft application${p.drafts === 1 ? '' : 's'} awaiting your review. Nothing has been sent.`
    : 'No applications were drafted. Review the leads and import the ones you like.';
  const subject = p.drafts ? `${p.drafts} draft${p.drafts === 1 ? '' : 's'} to review from your job agent` : `Your job agent found ${p.leads} lead${p.leads === 1 ? '' : 's'}`;
  return {
    subject,
    html: `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(p.search)}: ${p.leads} lead${p.leads === 1 ? '' : 's'}</h1>
<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#3f3f46">Hi ${esc(p.name.split(' ')[0] ?? '')}, your agent in ${esc(p.workspace)} finished a run.</p>
<p style="margin:0;font-size:14px;line-height:1.6;color:#3f3f46">${esc(draftLine)}</p></td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(p.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Review the run</a></td></tr>
</table></td></tr></table></body></html>`,
    text: `Hi ${p.name}, your agent in ${p.workspace} finished a run of "${p.search}": ${p.leads} lead(s). ${draftLine}\n\nReview the run: ${p.url}`,
  };
}
