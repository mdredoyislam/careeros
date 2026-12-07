import { esc, type Rendered } from '../mail/templates';

type Job = { title: string; company: string };

function wrap(title: string, body: string, cta: string, url: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${title}</h1>${body}</td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${cta}</a></td></tr>
</table></td></tr></table></body></html>`;
}
const para = (t: string) => `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#3f3f46;white-space:pre-line">${esc(t)}</p>`;

/** The agent applied on the job site after a human approved it. */
export function appliedMail(p: { name: string; job: Job; url: string }): Rendered {
  const line = `The agent submitted your approved application for ${p.job.title} at ${p.job.company} and the job site confirmed it.`;
  return {
    subject: `Applied: ${p.job.title} at ${p.job.company}`,
    html: wrap(`Applied to ${esc(p.job.title)}`, para(`Hi ${p.name.split(' ')[0] ?? ''},`) + para(line), 'See the confirmation', p.url),
    text: `Hi ${p.name}, ${line}\n\nSee the confirmation: ${p.url}`,
  };
}

/** The agent stopped and handed the application back. Nothing was retried. */
export function needsYouMail(p: { name: string; job: Job; url: string; message: string }): Rendered {
  const line = `The agent did not finish applying for ${p.job.title} at ${p.job.company}. It is still approved; apply by hand or retry.`;
  return {
    subject: `Action needed: apply to ${p.job.title} at ${p.job.company}`,
    html: wrap('The agent needs you', para(`Hi ${p.name.split(' ')[0] ?? ''},`) + para(line) + para(p.message), 'Open the application', p.url),
    text: `Hi ${p.name}, ${line}\n\n${p.message}\n\nOpen the application: ${p.url}`,
  };
}
