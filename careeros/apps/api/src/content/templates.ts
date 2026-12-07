import { esc, type Rendered } from '../mail/templates';
import { compose } from './platform';

const NAMES: Record<string, string> = { LINKEDIN: 'LinkedIn', X: 'X', FACEBOOK: 'Facebook' };

/** Sent when a scheduled post comes due. CareerOS never posts for the user, so the email carries the text to copy. */
export function postReady(p: { name: string; workspace: string; platform: string; body: string; hashtags: string[]; url: string }): Rendered {
  const network = NAMES[p.platform] ?? p.platform;
  const text = compose(p.body, p.hashtags);
  return {
    subject: `Ready to post on ${network}: your scheduled post`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">Time to post on ${esc(network)}</h1>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#3f3f46">Hi ${esc(p.name.split(' ')[0])}, a post you approved in ${esc(p.workspace)} is due. CareerOS has not published it: copy the text below and post it yourself.</p>
<pre style="margin:0;padding:14px 16px;background:#f4f4f5;border-radius:8px;font-family:inherit;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word">${esc(text)}</pre></td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(p.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Open in CareerOS</a></td></tr>
</table></td></tr></table></body></html>`,
    text: `Hi ${p.name}, a post you approved in ${p.workspace} is due on ${network}. CareerOS has not published it; copy the text below and post it yourself.\n\n---\n${text}\n---\n\nOpen in CareerOS: ${p.url}`,
  };
}
