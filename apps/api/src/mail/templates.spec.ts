import { esc, invitation, resetPassword, verifyEmail } from './templates';
import { maskEmail } from './mail.module';

describe('mail templates', () => {
  it('escapes attacker-controlled names and workspace titles', () => {
    const m = invitation({ inviter: '<img src=x onerror=alert(1)>', workspace: 'Acme "Inc"', role: 'ADMIN', url: 'https://app.test/invite/abc' });
    expect(m.html).not.toContain('<img src=x');
    expect(m.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(m.html).toContain('Acme &quot;Inc&quot;');
    expect(m.text).toContain('as Admin');
  });

  it('puts the link in both the HTML and plain-text parts', () => {
    for (const m of [verifyEmail({ name: 'Ayesha Rahman', url: 'https://app.test/verify-email?token=t1' }), resetPassword({ name: 'Ayesha', url: 'https://app.test/reset-password?token=t2' })]) {
      const url = m.text.match(/https:\/\/\S+/)![0];
      expect(m.html).toContain(esc(url));
    }
    expect(verifyEmail({ name: 'Ayesha Rahman', url: 'u' }).html).toContain('Welcome, Ayesha');
  });

  it('masks addresses for logs', () => {
    expect(maskEmail('ayesha@example.org')).toBe('a***@example.org');
  });
});
