import { esc, type Rendered } from '../mail/templates';

function card(heading: string, lines: string[], cta: { label: string; url: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#3f3f46">${esc(l)}</p>`).join('\n')}</td></tr>
<tr><td style="padding:16px 32px 28px"><a href="${esc(cta.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${esc(cta.label)}</a></td></tr>
</table></td></tr></table></body></html>`;
}

const KIND_LABEL: Record<string, string> = {
  UPWORK_PROPOSAL: 'Upwork proposal', FIVERR_GIG_UPDATE: 'Fiverr gig update', UPWORK_PROFILE_UPDATE: 'Upwork profile update', FIVERR_PROFILE_UPDATE: 'Fiverr profile update',
};
export const kindLabel = (k: string) => KIND_LABEL[k] ?? 'marketplace task';

/** To owners/admins when a draft is sent for approval. Nothing has been sent to the site yet. */
export function approvalNeeded(p: { workspace: string; kind: string; title: string; by: string; url: string }): Rendered {
  const what = kindLabel(p.kind);
  const lines = [`${p.by} asked for approval of a ${what} in ${p.workspace}: "${p.title}".`, 'Nothing has been sent. It only goes out after an owner or admin approves it and someone presses Run.'];
  return {
    subject: `Approval needed: ${what} "${p.title.slice(0, 60)}"`,
    html: card(`Approve a ${what}?`, lines, { label: 'Review the draft', url: p.url }),
    text: `${lines.join('\n\n')}\n\nReview it: ${p.url}`,
  };
}

/** The browser stopped and needs a person (CAPTCHA, unknown 2FA, new layout, ambiguous submit). */
export function needsUser(p: { workspace: string; kind: string; title: string; message: string; url: string }): Rendered {
  const what = kindLabel(p.kind);
  const lines = [`The browser stopped while working on the ${what} "${p.title}" in ${p.workspace}.`, p.message, 'Use "Open browser to fix" on the Marketplace page, resolve it yourself, then retry.'];
  return {
    subject: `Action needed: ${what} "${p.title.slice(0, 60)}"`,
    html: card('The browser needs you', lines, { label: 'Open Marketplace', url: p.url }),
    text: `${lines.join('\n\n')}\n\n${p.url}`,
  };
}
