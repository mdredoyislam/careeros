// Pure helpers for a mailbox connected with an app password: which IMAP/SMTP servers to use, and the email we send.
// No I/O here, so it is unit-tested directly.

export interface MailServers { imap: { host: string; port: number }; smtp: { host: string; port: number; secure: boolean } }

/** Common providers. An app password (not the normal password) is needed for Gmail, Outlook, Yahoo and iCloud. */
const KNOWN: { domains: RegExp; servers: MailServers; help: string }[] = [
  { domains: /^(gmail|googlemail)\.com$/, servers: { imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true } }, help: 'https://myaccount.google.com/apppasswords' },
  { domains: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, servers: { imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587, secure: false } }, help: 'https://account.live.com/proofs/AppPassword' },
  { domains: /^(yahoo|ymail)\.[a-z.]+$/, servers: { imap: { host: 'imap.mail.yahoo.com', port: 993 }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true } }, help: 'https://login.yahoo.com/account/security' },
  { domains: /^(icloud|me|mac)\.com$/, servers: { imap: { host: 'imap.mail.me.com', port: 993 }, smtp: { host: 'smtp.mail.me.com', port: 587, secure: false } }, help: 'https://appleid.apple.com' },
  { domains: /^zoho\.[a-z.]+$/, servers: { imap: { host: 'imap.zoho.com', port: 993 }, smtp: { host: 'smtp.zoho.com', port: 465, secure: true } }, help: 'https://accounts.zoho.com' },
];

/** Servers for an address, or null for a domain we don't know (custom domains: not supported yet). */
export function serversFor(address: string): { servers: MailServers; help: string } | null {
  const domain = address.split('@')[1]?.toLowerCase().trim() ?? '';
  const k = KNOWN.find((x) => x.domains.test(domain));
  return k ? { servers: k.servers, help: k.help } : null;
}

/** Senders whose mail we read as job alerts; the IMAP search only asks for these, never the whole inbox. */
export const ALERT_FROM = ['linkedin.com', 'indeed.com', 'bdjobs.com', 'glassdoor.com', 'upwork.com', 'himalayas.app', 'facebookmail.com'];

const CRLF = /[\r\n]+/g;
const oneLine = (s: string, n: number) => s.replace(CRLF, ' ').trim().slice(0, n);

/** The application email: subject, body (the approved cover letter) and the CV PDF name. Header values are single-line. */
export function applicationMail(x: { jobTitle: string; company: string; name: string; coverLetter: string; source?: string }) {
  const name = oneLine(x.name, 100) || 'Applicant';
  return {
    subject: oneLine(`Application for ${x.jobTitle}${x.source ? ` (${x.source})` : ''} - ${name}`, 200),
    text: `${x.coverLetter.trim()}\n\n--\n${name}\n(CV attached as PDF)`,
    fileName: `${name.replace(/[^\w .-]+/g, '').replace(/\s+/g, ' ').trim() || 'CV'} - CV.pdf`,
  };
}

/** Address the agent may send to: one plain mailbox, never a list or header injection. */
export function isSendableAddress(a: string | null | undefined): a is string {
  return !!a && a.length <= 254 && /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(a);
}
