import { sample } from '../cv/cv.fixture';
import {
  copyProblem, gigTags, guardFiverrProfile, guardGig, guardUpworkProfile, PROFILE_LIMITS, templateFiverrProfile, templateGig, templateProposal, templateUpworkProfile, GIG_LIMITS,
} from './copy';
import { extractVerification, fromSite, gmailQuery, pickVerification } from './gmail-code';
import { canClaim, checkAction, incomplete, limitError, limitKindOf, marketLimit, type TaskFacts } from './rules';
import { approvalNeeded, needsUser } from './templates';
import * as F from './fixtures';

const facts = (o: Partial<TaskFacts> = {}): TaskFacts => ({ status: 'DRAFT', approved: false, ambiguous: false, ...o });

describe('approval rules', () => {
  it('members draft and request; only owners/admins approve or decline', () => {
    expect(checkAction('request', facts(), 'MEMBER')).toEqual({ ok: true, to: 'PENDING_APPROVAL' });
    const pending = facts({ status: 'PENDING_APPROVAL' });
    expect(checkAction('approve', pending, 'MEMBER')).toMatchObject({ ok: false, code: 403 });
    expect(checkAction('decline', pending, 'MEMBER')).toMatchObject({ ok: false, code: 403 });
    expect(checkAction('approve', pending, 'VIEWER')).toMatchObject({ ok: false, code: 403 });
    expect(checkAction('approve', pending, 'ADMIN')).toEqual({ ok: true, to: 'APPROVED' });
    expect(checkAction('approve', pending, 'OWNER')).toEqual({ ok: true, to: 'APPROVED' });
    expect(checkAction('decline', pending, 'OWNER')).toEqual({ ok: true, to: 'DRAFT' });
    expect(checkAction('approve', facts(), 'OWNER')).toMatchObject({ ok: false, code: 409 }); // must be requested first
  });

  it('viewers can do nothing', () => {
    for (const a of ['edit', 'request', 'cancel', 'run'] as const) expect(checkAction(a, facts({ status: 'APPROVED', approved: true }), 'VIEWER')).toMatchObject({ ok: false, code: 403 });
  });

  it('cannot run unapproved tasks, whoever asks', () => {
    for (const status of ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'] as const) {
      expect(checkAction('run', facts({ status }), 'OWNER')).toMatchObject({ ok: false, code: 409 });
    }
    // NEEDS_USER/FAILED without an approval (e.g. data drift) is refused too.
    expect(checkAction('run', facts({ status: 'NEEDS_USER', approved: false }), 'OWNER')).toMatchObject({ ok: false });
    expect(checkAction('run', facts({ status: 'APPROVED', approved: true }), 'MEMBER')).toEqual({ ok: true, to: 'RUNNING' });
  });

  it('one approval = one submit: DONE and RUNNING are refused', () => {
    expect(checkAction('run', facts({ status: 'DONE', approved: true }), 'OWNER')).toMatchObject({ ok: false, code: 409, message: expect.stringMatching(/exactly once/) });
    expect(checkAction('run', facts({ status: 'RUNNING', approved: true }), 'OWNER')).toMatchObject({ ok: false, code: 409 });
    expect(canClaim(facts({ status: 'DONE', approved: true }))).toBe(false);
    expect(canClaim(facts({ status: 'RUNNING', approved: true }))).toBe(false);
    expect(canClaim(facts({ status: 'APPROVED', approved: true }))).toBe(true);
    expect(canClaim(facts({ status: 'APPROVED', approved: false }))).toBe(false);
  });

  it('any edit, even after approval, resets to DRAFT; running/done tasks cannot be edited', () => {
    for (const status of ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'NEEDS_USER', 'FAILED'] as const) {
      expect(checkAction('edit', facts({ status, approved: status === 'APPROVED' }), 'MEMBER')).toEqual({ ok: true, to: 'DRAFT' });
    }
    for (const status of ['RUNNING', 'DONE', 'CANCELLED'] as const) expect(checkAction('edit', facts({ status }), 'OWNER')).toMatchObject({ ok: false, code: 409 });
  });

  it('an ambiguous run needs an explicit "I checked the site" before retrying', () => {
    const t = facts({ status: 'NEEDS_USER', approved: true, ambiguous: true });
    expect(checkAction('run', t, 'OWNER')).toMatchObject({ ok: false, code: 409, message: expect.stringMatching(/Check the site/) });
    expect(checkAction('run', t, 'OWNER', { checked: true })).toEqual({ ok: true, to: 'RUNNING' });
    expect(checkAction('run', facts({ status: 'NEEDS_USER', approved: true }), 'OWNER')).toEqual({ ok: true, to: 'RUNNING' });
  });

  it('requires content before approval', () => {
    expect(incomplete('UPWORK_PROPOSAL', { jobUrl: 'https://www.upwork.com/jobs/~021', coverLetter: 'too short' })).toMatch(/50 characters/);
    expect(incomplete('UPWORK_PROPOSAL', { jobUrl: 'https://www.upwork.com/jobs/~021', coverLetter: 'x'.repeat(60) })).toBeNull();
    expect(incomplete('FIVERR_GIG_UPDATE', { gigUrl: 'https://www.fiverr.com/a/b' })).toMatch(/at least one/);
    expect(incomplete('FIVERR_GIG_UPDATE', { gigUrl: 'https://www.fiverr.com/a/b', tags: ['React'] })).toBeNull();
  });
});

describe('daily limits', () => {
  it('Pro: 10 proposals and 3 gig updates per account per 24h; Free is lower', () => {
    expect(marketLimit('PRO', 'proposal')).toBe(10);
    expect(marketLimit('PRO', 'gig')).toBe(3);
    expect(marketLimit('FREE', 'proposal')).toBeLessThan(10);
    expect(limitError('PRO', 'proposal', 9)).toBeNull();
    expect(limitError('PRO', 'proposal', 10)).toMatch(/10 proposals per account per 24 hours/);
    expect(limitError('FREE', 'gig', marketLimit('FREE', 'gig'))).toMatch(/Free plan/);
  });
});

describe('Gmail verification codes', () => {
  it('queries only the site sender after the login started', () => {
    expect(gmailQuery('UPWORK', F.T0)).toBe(`from:upwork.com after:${F.T0.getTime() / 1000}`);
  });

  it('takes the code from an Upwork mail, ignoring order numbers', () => {
    expect(pickVerification([F.upworkCodeMail], 'UPWORK', F.T0)).toEqual({ code: '482913' });
  });

  it('ignores mail from before the attempt, other senders and look-alike domains', () => {
    expect(pickVerification([F.upworkOldCodeMail], 'UPWORK', F.T0)).toBeNull();
    expect(pickVerification([F.phishingMail], 'UPWORK', F.T0)).toBeNull();
    expect(pickVerification([F.fiverrCodeMail], 'UPWORK', F.T0)).toBeNull();
    expect(pickVerification([F.newsletterMail], 'UPWORK', F.T0)).toBeNull();
    expect(pickVerification([F.upworkOldCodeMail, F.phishingMail, F.upworkCodeMail], 'UPWORK', F.T0)).toEqual({ code: '482913' });
  });

  it('takes a same-site verification link (never unsubscribe or other domains)', () => {
    expect(pickVerification([F.fiverrLinkMail], 'FIVERR', F.T0)).toEqual({ link: 'https://www.fiverr.com/verify_device?token=abc123&u=9' });
    expect(pickVerification([F.fiverrCodeMail], 'FIVERR', F.T0)).toEqual({ code: '5821' });
  });

  it('sender check uses the address domain', () => {
    expect(fromSite('Upwork <donotreply@upwork.com>', 'UPWORK')).toBe(true);
    expect(fromSite('no-reply@mail.upwork.com', 'UPWORK')).toBe(true);
    expect(fromSite('Upwork <x@upwork.com.evil.example>', 'UPWORK')).toBe(false);
    expect(fromSite('"upwork.com" <x@evil.example>', 'UPWORK')).toBe(false);
  });

  it('codes need code-ish words nearby; years and prices are ignored', () => {
    expect(extractVerification('Your order 123456 has shipped', [], 'UPWORK')).toBeNull();
    expect(extractVerification('Verification code: 2026', [], 'UPWORK')).toBeNull();
    expect(extractVerification('Enter verification code 0042 to continue', [], 'UPWORK')).toEqual({ code: '0042' });
    expect(extractVerification('code 123', [], 'UPWORK')).toBeNull(); // too short
  });
});

describe('copy from CV facts', () => {
  const cv = sample();
  const job = { title: 'React dashboard for a fintech startup', snippet: 'We need React and TypeScript, Node.js APIs and performance work.' };

  it('template proposal uses CV facts only and passes its own guard', () => {
    const text = templateProposal(job, cv);
    expect(text).toMatch(/Senior Frontend Engineer at bKash/);
    expect(text).toMatch(/React/);
    expect(text).toMatch(/Ayesha Rahman$/);
    expect(copyProblem(text, cv, `${job.title}\n${job.snippet}`)).toBeNull();
  });

  it('the guard catches invented skills, numbers and clients', () => {
    expect(copyProblem('I have shipped Kubernetes clusters for years.', cv)).toMatch(/new skill "Kubernetes"/);
    expect(copyProblem('I have delivered 250 projects with 5-star reviews.', cv)).toMatch(/new number/);
    expect(copyProblem('I recently built the checkout for Shopify Plus clients.', cv)).toMatch(/new name/);
    expect(copyProblem('I cut page load time by 38% at bKash.', cv)).toBeNull();
  });

  it('gig copy: tags are CV skills only, the title fits Fiverr, and the template passes the guard', () => {
    const g = templateGig(cv, 'I will build your React and TypeScript dashboard');
    expect(g.tags.every((t) => cv.skills.includes(t))).toBe(true);
    expect(g.tags.slice(0, 2)).toEqual(['React', 'TypeScript']);
    expect(g.title.length).toBeLessThanOrEqual(GIG_LIMITS.title);
    expect(g.title).toMatch(/^I will/);
    expect(g.description.length).toBeLessThanOrEqual(GIG_LIMITS.description);
    expect(copyProblem(g.description, cv)).toBeNull();
    expect(gigTags(cv, '')).toHaveLength(5);
  });

  it('guardGig drops foreign tags and reverts invented claims', () => {
    const r = guardGig({ title: 'I will build React apps for 500+ happy clients', description: 'Trusted by Google and Netflix. '.repeat(5), tags: ['React', 'Kubernetes', 'typescript'] }, cv, '');
    expect(r.copy.tags).toEqual(['React', 'TypeScript']);
    expect(r.copy.title).not.toMatch(/500/);
    expect(r.copy.description).not.toMatch(/Google|Netflix/);
    expect(r.reverted.length).toBe(3);
  });
});

describe('profile updates', () => {
  const cv = sample();

  it('Upwork template: headline as title, summary + real bullets, CV skills only, and never a rate', () => {
    const p = templateUpworkProfile(cv);
    expect(p.title).toBe('Frontend Engineer');
    expect(p.overview.startsWith(cv.summary)).toBe(true);
    expect(p.skills.every((s) => cv.skills.includes(s))).toBe(true);
    expect(p).not.toHaveProperty('hourlyRate');
    expect(copyProblem(p.overview, cv)).toBeNull();
    expect(p.overview.length).toBeLessThanOrEqual(PROFILE_LIMITS.upworkOverview);
  });

  it('Fiverr template stays under 600 characters and only restates the CV', () => {
    const long = { ...cv, summary: `${cv.summary} `.repeat(10).trim() };
    const p = templateFiverrProfile(long);
    expect(p.description.length).toBeLessThanOrEqual(PROFILE_LIMITS.fiverrDescription);
    expect(copyProblem(templateFiverrProfile(cv).description, cv)).toBeNull();
    expect(p.skills.every((s) => cv.skills.includes(s))).toBe(true);
  });

  it('an empty CV gives empty fields, not invented ones', () => {
    const empty = { ...cv, basics: { ...cv.basics, headline: '' }, summary: '', skills: [], experience: [] };
    expect(templateUpworkProfile(empty)).toEqual({ title: '', overview: '', skills: [] });
    expect(incomplete('UPWORK_PROFILE_UPDATE', { title: null, overview: null, skills: [], hourlyRate: null })).toMatch(/at least one/);
  });

  it('guards AI profile copy field by field', () => {
    const g = guardUpworkProfile({
      title: 'Top Rated Plus Frontend Engineer with 10 years',
      overview: `${cv.summary} I helped Google ship 300 apps.`,
      skills: ['react', 'Kubernetes', 'TypeScript'],
    }, cv);
    expect(g.copy.title).toBe('Frontend Engineer');
    expect(g.copy.overview).toBe(templateUpworkProfile(cv).overview);
    expect(g.copy.skills).toEqual(['React', 'TypeScript']);
    expect(g.reverted.join(' ')).toMatch(/Skills.*Title.*Overview/);

    const ok = guardFiverrProfile({ description: cv.summary, skills: ['Figma'] }, cv);
    expect(ok).toEqual({ copy: { description: cv.summary, skills: ['Figma'] }, reverted: [] });
    expect(guardFiverrProfile({ description: 'x'.repeat(700), skills: [] }, cv).copy.description).toBe(templateFiverrProfile(cv).description);
  });

  it('1 profile update per account per day on both plans; completeness per site', () => {
    expect(limitKindOf('UPWORK_PROFILE_UPDATE')).toBe('profile');
    expect(limitKindOf('FIVERR_PROFILE_UPDATE')).toBe('profile');
    expect(marketLimit('FREE', 'profile')).toBe(1);
    expect(marketLimit('PRO', 'profile')).toBe(1);
    expect(limitError('PRO', 'profile', 0)).toBeNull();
    expect(limitError('PRO', 'profile', 1)).toMatch(/1 profile update per account per 24 hours/);
    expect(incomplete('UPWORK_PROFILE_UPDATE', { hourlyRate: 40 })).toBeNull();
    expect(incomplete('FIVERR_PROFILE_UPDATE', { description: 'Hello there' })).toMatch(/profile link/);
    expect(incomplete('FIVERR_PROFILE_UPDATE', { profileUrl: 'https://www.fiverr.com/rina', skills: [] })).toMatch(/description or skills/);
    expect(incomplete('FIVERR_PROFILE_UPDATE', { profileUrl: 'https://www.fiverr.com/rina', skills: ['React'] })).toBeNull();
  });

  it('emails name the profile kinds', () => {
    expect(approvalNeeded({ workspace: 'W', kind: 'UPWORK_PROFILE_UPDATE', title: 't', by: 'A', url: 'https://x' }).text).toMatch(/Upwork profile update/);
  });
});

describe('emails', () => {
  it('approval mail says nothing has been sent and escapes user text', () => {
    const m = approvalNeeded({ workspace: 'W<s>', kind: 'UPWORK_PROPOSAL', title: 'React <b>job</b>', by: 'Rina', url: 'https://app.test/w/1/marketplace' });
    expect(m.text).toMatch(/Nothing has been sent/);
    expect(m.html).not.toMatch(/<b>job<\/b>/);
    expect(m.html).toMatch(/&lt;b&gt;/);
  });

  it('needs-user mail carries the message and the fix instructions', () => {
    const m = needsUser({ workspace: 'W', kind: 'FIVERR_GIG_UPDATE', title: 'Gig', message: 'The site is showing a CAPTCHA.', url: 'https://app.test' });
    expect(m.subject).toMatch(/Action needed/);
    expect(m.text).toMatch(/CAPTCHA/);
    expect(m.text).toMatch(/Open browser to fix/);
  });
});
