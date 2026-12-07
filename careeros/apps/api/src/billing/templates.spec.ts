import { upgradeDecision } from './templates';

describe('upgradeDecision', () => {
  it('escapes user values and states the verdict', () => {
    const m = upgradeDecision({ name: '<b>Eve</b> X', workspace: '<img src=x onerror=1>', approved: true, url: 'https://app.test/w/1/billing' });
    expect(m.subject).toContain('approved');
    expect(m.html).not.toContain('<img src=x');
    expect(m.html).toContain('&lt;img src=x onerror=1&gt;');
    expect(m.html).not.toContain('<b>Eve</b>');
    expect(upgradeDecision({ name: 'A', workspace: 'W', approved: false, url: 'u' }).text).toContain('declined');
  });
});
