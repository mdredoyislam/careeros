import { bkashInfo } from '../billing/billing.module';
import { checkFormat, statusFor } from '../connections/platforms';
import { needsTailor, shortlist, TAILOR_MARGIN } from '../agent/steps';
import { parseAlert } from '../discovery/sources/gmail-alerts';
import { applicationMail, isSendableAddress, serversFor } from './servers';

describe('mailbox servers', () => {
  it('knows the big providers and refuses custom domains', () => {
    expect(serversFor('me@gmail.com')?.servers.imap.host).toBe('imap.gmail.com');
    expect(serversFor('me@Outlook.com')?.servers.smtp).toEqual({ host: 'smtp.office365.com', port: 587, secure: false });
    expect(serversFor('me@yahoo.co.uk')?.servers.imap.host).toBe('imap.mail.yahoo.com');
    expect(serversFor('me@company.test')).toBeNull();
  });
  it('an EMAIL connection is an address plus an app password', () => {
    expect(checkFormat('EMAIL', 'me@gmail.com', true)).toEqual([]);
    expect(checkFormat('EMAIL', 'not-an-email', true)).toEqual(['Not a valid email address']);
    expect(checkFormat('EMAIL', 'me@gmail.com', false)).toEqual(['No app password saved']);
    expect(statusFor('EMAIL', [], true)).toBe('CONNECTED');
  });
});

describe('application email', () => {
  it('keeps headers on one line and names the PDF after the candidate', () => {
    const m = applicationMail({ jobTitle: 'Frontend Engineer\r\nBcc: evil@x.test', company: 'Acme', name: 'Rina Das', coverLetter: '  Dear team,\nI build React apps.  ' });
    expect(m.subject).toBe('Application for Frontend Engineer Bcc: evil@x.test - Rina Das');
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text.startsWith('Dear team,\nI build React apps.')).toBe(true);
    expect(m.fileName).toBe('Rina Das - CV.pdf');
  });
  it('sends only to one plain address', () => {
    expect(isSendableAddress('hr@acme.test')).toBe(true);
    for (const a of ['', null, 'a@b', 'hr@acme.test, boss@x.test', 'hr@acme.test\nBcc: x@y.z', '<hr@acme.test>']) expect(isSendableAddress(a)).toBe(false);
  });
});

describe('IMAP alerts use the same parser as Gmail', () => {
  it('reads a LinkedIn alert from a decoded message', () => {
    const l = parseAlert({ id: 'me@gmail.com:42', from: 'LinkedIn <jobalerts-noreply@linkedin.com>', subject: 'React Developer at Pathao', text: 'View https://www.linkedin.com/comm/jobs/view/4012345678?x=1', date: new Date('2026-12-01') }, 'EMAIL_ALERTS');
    expect(l).toMatchObject({ source: 'EMAIL_ALERTS', externalId: 'me@gmail.com:42', title: 'React Developer', company: 'Pathao', url: 'https://www.linkedin.com/comm/jobs/view/4012345678' });
  });
});

describe('auto-tailor shortlist', () => {
  const at = new Date('2026-12-01');
  const leads = [{ id: 'hi', score: 82, status: 'NEW', jobId: null, foundAt: at }, { id: 'mid', score: 45, status: 'NEW', jobId: null, foundAt: at }, { id: 'lo', score: 20, status: 'NEW', jobId: null, foundAt: at }];
  it('adds near misses after the matches only when tailoring is on', () => {
    expect(shortlist(leads, ['hi', 'mid', 'lo'], 60, 5).map((l) => l.id)).toEqual(['hi']);
    expect(shortlist(leads, ['hi', 'mid', 'lo'], 60, 5, true).map((l) => l.id)).toEqual(['hi', 'mid']); // 20 < 60 - 30
    expect(shortlist(leads, ['hi', 'mid'], 60, 1, true).map((l) => l.id)).toEqual(['hi']); // matches first
    expect(TAILOR_MARGIN).toBe(30);
    expect(needsTailor(45, 60)).toBe(true);
    expect(needsTailor(60, 60)).toBe(false);
    expect(needsTailor(null, 60)).toBe(false);
  });
});

describe('bKash', () => {
  it('defaults to the configured personal number and a price; rejects junk', () => {
    expect(bkashInfo({})).toEqual({ number: '01770930936', priceBdt: 499, type: 'Personal (Send Money)' });
    expect(bkashInfo({ BKASH_NUMBER: '+880 1711-000000', PRO_PRICE_BDT: '999' })).toMatchObject({ number: '01711000000', priceBdt: 999 });
    expect(bkashInfo({ BKASH_NUMBER: 'abc' }).number).toBeNull();
    expect(bkashInfo({ PRO_PRICE_BDT: '-5' }).priceBdt).toBe(499);
  });
});
