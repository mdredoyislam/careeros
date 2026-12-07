// Transactional email templates. Pure functions (no I/O) so they are unit-tested directly.
// Every user-supplied value goes through esc() — names and workspace titles are attacker-controlled.

export interface Rendered { subject: string; html: string; text: string }

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function layout(o: { preheader: string; heading: string; body: string; cta: { label: string; url: string }; footnote: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
<span style="display:none;max-height:0;overflow:hidden">${esc(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0"><strong style="font-size:15px;letter-spacing:-0.01em">CareerOS</strong></td></tr>
<tr><td style="padding:20px 32px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(o.heading)}</h1>
<div style="font-size:14px;line-height:1.6;color:#3f3f46">${o.body}</div></td></tr>
<tr><td style="padding:16px 32px 8px"><a href="${esc(o.cta.url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${esc(o.cta.label)}</a></td></tr>
<tr><td style="padding:8px 32px 28px;font-size:12px;line-height:1.6;color:#71717a">Or paste this link into your browser:<br><span style="word-break:break-all">${esc(o.cta.url)}</span><br><br>${esc(o.footnote)}</td></tr>
</table></td></tr></table></body></html>`;
}

export function verifyEmail(p: { name: string; url: string }): Rendered {
  return {
    subject: 'Verify your email for CareerOS',
    html: layout({
      preheader: 'Confirm your email to finish setting up CareerOS.',
      heading: `Welcome, ${p.name.split(' ')[0]}`,
      body: `<p style="margin:0">Confirm this is your email address so we can send you job matches, approvals and account alerts.</p>`,
      cta: { label: 'Verify email', url: p.url },
      footnote: 'This link expires in 24 hours. If you didn’t create a CareerOS account, ignore this email.',
    }),
    text: `Welcome to CareerOS, ${p.name}.\n\nVerify your email: ${p.url}\n\nThis link expires in 24 hours. If you didn't create an account, ignore this email.`,
  };
}

export function resetPassword(p: { name: string; url: string }): Rendered {
  return {
    subject: 'Reset your CareerOS password',
    html: layout({
      preheader: 'Use this link to choose a new password.',
      heading: 'Reset your password',
      body: `<p style="margin:0">Hi ${esc(p.name.split(' ')[0])}, we received a request to reset your password. Choosing a new one signs you out everywhere else.</p>`,
      cta: { label: 'Choose a new password', url: p.url },
      footnote: 'This link expires in 1 hour and works once. If you didn’t ask for this, you can ignore this email — your password stays the same.',
    }),
    text: `Hi ${p.name},\n\nReset your CareerOS password: ${p.url}\n\nThis link expires in 1 hour and works once. If you didn't ask for this, ignore this email.`,
  };
}

export function invitation(p: { inviter: string; workspace: string; role: string; url: string }): Rendered {
  const role = p.role[0] + p.role.slice(1).toLowerCase();
  return {
    subject: `${p.inviter} invited you to ${p.workspace} on CareerOS`,
    html: layout({
      preheader: `Join ${p.workspace} as ${role}.`,
      heading: `Join ${p.workspace}`,
      body: `<p style="margin:0"><strong>${esc(p.inviter)}</strong> invited you to the <strong>${esc(p.workspace)}</strong> workspace as <strong>${esc(role)}</strong>.</p>`,
      cta: { label: 'Accept invitation', url: p.url },
      footnote: 'This invitation expires in 7 days and only works for this email address.',
    }),
    text: `${p.inviter} invited you to ${p.workspace} on CareerOS as ${role}.\n\nAccept: ${p.url}\n\nThis invitation expires in 7 days and only works for this email address.`,
  };
}
