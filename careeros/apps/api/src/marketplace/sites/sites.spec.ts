import { detectChallengeHtml, onSite } from './common';
import { fiverrLoginStep, fiverrLooksLoggedIn, gigEditorState, parseFiverrProfileUrl, parseGigUrl, sellerProfileState } from './fiverr';
import { parseUpworkSearch, postedToDate, profileSaveError, proposalPageState, proposalSubmitted, upworkJobId, upworkLoginStep, upworkLooksLoggedIn, upworkProfileState, upworkProfileUrl } from './upwork';
import * as F from '../fixtures';

const U = 'https://www.upwork.com';

describe('challenge detection', () => {
  it('flags the real Cloudflare and PerimeterX challenge pages', () => {
    expect(detectChallengeHtml(F.real('upwork-cloudflare.html'), `${U}/ab/account-security/login`)?.kind).toBe('cloudflare');
    expect(detectChallengeHtml(F.real('fiverr-perimeterx.html'), 'https://www.fiverr.com/login')?.kind).toBe('perimeterx');
  });

  it('flags CAPTCHA widgets and "verify you are human" text, and says how to fix it', () => {
    const c = detectChallengeHtml('<html><body><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe></body></html>');
    expect(c?.kind).toBe('captcha');
    expect(c?.message).toMatch(/Open browser to fix/);
    expect(detectChallengeHtml('<html><body><p>Please verify you are human to continue</p></body></html>')?.kind).toBe('human-check');
    expect(detectChallengeHtml('<html><body></body></html>', 'https://www.upwork.com/cdn-cgi/challenge-platform/h/b')?.kind).toBe('cloudflare');
  });

  it('does not flag normal pages', () => {
    for (const h of [F.real('upwork-public-jobs.html'), F.upworkSearch, F.upworkLoginUsername, F.fiverrEditor, F.upworkApplyForm]) expect(detectChallengeHtml(h)).toBeNull();
  });
});

describe('Upwork parsers', () => {
  it('reads job ids from every URL form', () => {
    expect(upworkJobId('https://www.upwork.com/jobs/React-dev_~021999888777666555444/?ref=x')).toBe('~021999888777666555444');
    expect(upworkJobId('https://www.upwork.com/freelance-jobs/apply/Full-Stack_~022128924989750041553/')).toBe('~022128924989750041553');
    expect(upworkJobId('https://www.upwork.com/nx/search/jobs/details/~01AAAABBBBCCCCDDDD')).toBe('~01aaaabbbbccccdddd');
    expect(upworkJobId('https://www.upwork.com/jobs/no-id')).toBeNull();
  });

  it('parses the real public job tiles (title, url, budget, posted, snippet)', () => {
    const jobs = parseUpworkSearch(F.real('upwork-public-jobs.html'));
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    expect(new Set(jobs.map((j) => j.externalId)).size).toBe(jobs.length); // title + "see more" links collapse
    expect(jobs[0]).toMatchObject({
      externalId: '~022128924989750041553',
      url: 'https://www.upwork.com/jobs/~022128924989750041553',
      title: expect.stringMatching(/^Full-Stack Mobile App Developer/),
      budget: expect.stringMatching(/\$5,000/),
      posted: '1 day ago',
    });
    expect(jobs[0].snippet).toMatch(/Fitness/);
  });

  it('parses the logged-in search layout, dedupes, and ignores off-site links', () => {
    const jobs = parseUpworkSearch(F.upworkSearch);
    expect(jobs.map((j) => j.externalId)).toEqual(['~021999888777666555444', '~01aaaabbbbccccdddd']);
    expect(jobs[0]).toMatchObject({ title: 'React & TypeScript dashboard for fintech startup', budget: 'Hourly: $30.00 - $55.00', posted: '2 hours ago' });
    expect(jobs[0].snippet).toBe('We need a React developer to rebuild our merchant dashboard in TypeScript. Performance matters.');
    expect(jobs[1]).toMatchObject({ budget: expect.stringMatching(/\$500/), posted: 'yesterday' });
  });

  it('converts posted labels to dates and leaves unclear ones null', () => {
    const now = new Date('2026-12-06T12:00:00Z');
    expect(postedToDate('2 hours ago', now)?.toISOString()).toBe('2026-12-06T10:00:00.000Z');
    expect(postedToDate('yesterday', now)?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(postedToDate('3 days ago', now)?.toISOString()).toBe('2026-12-03T12:00:00.000Z');
    expect(postedToDate('soonish', now)).toBeNull();
    expect(postedToDate(null, now)).toBeNull();
  });

  it('classifies each login step, and anything unknown as unknown', () => {
    const login = `${U}/ab/account-security/login`;
    expect(upworkLoginStep(F.upworkLoginUsername, login)).toBe('username');
    expect(upworkLoginStep(F.upworkLoginPassword, login)).toBe('password');
    expect(upworkLoginStep(F.upworkLoginCode, `${U}/ab/account-security/device-authorization`)).toBe('email-code');
    expect(upworkLoginStep(F.upworkLoginSecurityQ, login)).toBe('unknown-2fa');
    expect(upworkLoginStep(F.upworkLoginWrong, login)).toBe('bad-credentials');
    expect(upworkLoginStep(F.upworkLoginOdd, login)).toBe('unknown');
    expect(upworkLoginStep(F.upworkFindWork, `${U}/nx/find-work/`)).toBe('logged-in');
  });

  it('decides signed-in without navigating', () => {
    expect(upworkLooksLoggedIn(F.upworkFindWork, `${U}/nx/find-work/`)).toBe(true);
    expect(upworkLooksLoggedIn(F.upworkPublicHome, `${U}/`)).toBe(false);
    expect(upworkLooksLoggedIn(F.upworkFindWork, 'https://evil.example/nx/find-work/')).toBe(false);
  });

  it('classifies the proposal page and the confirmation', () => {
    expect(proposalPageState(F.upworkApplyForm, `${U}/ab/proposals/job/~021/apply/`)).toBe('form');
    expect(proposalPageState(F.upworkApplyAlready, `${U}/ab/proposals/job/~021/apply/`)).toBe('already-submitted');
    expect(proposalPageState(F.upworkApplyClosed, `${U}/ab/proposals/job/~021/apply/`)).toBe('unavailable');
    expect(proposalPageState(F.upworkLoginUsername, `${U}/ab/account-security/login`)).toBe('login');
    expect(proposalPageState(F.upworkLoginOdd, `${U}/ab/proposals/job/~021/apply/`)).toBe('unknown');
    expect(proposalSubmitted(F.upworkSubmitted, `${U}/ab/proposals/job/~021/apply/`)).toBe(true);
    expect(proposalSubmitted(F.upworkApplyForm, `${U}/ab/proposals/job/~021/apply/`)).toBe(false);
  });
});

describe('Fiverr parsers', () => {
  it('parses public and editor gig URLs, only on fiverr.com', () => {
    expect(parseGigUrl('https://www.fiverr.com/rina_dev/build-a-react-dashboard')).toEqual({ user: 'rina_dev', slug: 'build-a-react-dashboard' });
    expect(parseGigUrl('https://www.fiverr.com/users/rina_dev/manage_gigs/build-a-react-dashboard/edit?step=0')).toEqual({ user: 'rina_dev', slug: 'build-a-react-dashboard' });
    expect(parseGigUrl('https://www.fiverr.com/categories/programming-tech')).toBeNull();
    expect(parseGigUrl('https://fiverr.com.evil.example/rina/gig')).toBeNull();
    expect(parseGigUrl('http://www.fiverr.com/rina/gig')).toBeNull();
  });

  it('classifies login steps and signed-in state', () => {
    const login = 'https://www.fiverr.com/login';
    expect(fiverrLoginStep(F.fiverrLoginPicker, login)).toBe('username');
    expect(fiverrLoginStep(F.fiverrLoginForm, login)).toBe('password');
    expect(fiverrLoginStep(F.fiverrLoginCode, login)).toBe('email-code');
    expect(fiverrLoginStep(F.fiverrDashboard, 'https://www.fiverr.com/seller_dashboard')).toBe('logged-in');
    expect(fiverrLooksLoggedIn(F.fiverrPublic, 'https://www.fiverr.com/')).toBe(false);
    expect(fiverrLooksLoggedIn(F.fiverrDashboard, 'https://www.fiverr.com/')).toBe(true);
  });

  it('recognises the gig editor and refuses anything else', () => {
    const url = 'https://www.fiverr.com/users/rina_dev/manage_gigs/x/edit';
    expect(gigEditorState(F.fiverrEditor, url)).toBe('editor');
    expect(gigEditorState(F.fiverrNotOwner, url)).toBe('not-owner');
    expect(gigEditorState(F.fiverrLoginForm, 'https://www.fiverr.com/login')).toBe('login');
    expect(gigEditorState(F.upworkLoginOdd, url)).toBe('unknown');
  });
});

describe('profile pages (synthetic fixtures: real logged-in markup is unverified)', () => {
  it('Upwork: only own profile links, and the editor is recognised by its edit buttons', () => {
    expect(upworkProfileUrl(`${U}/freelancers/~01abcdef1234567890`)).toBe(`${U}/freelancers/~01abcdef1234567890`);
    expect(upworkProfileUrl(`${U}/freelancers/settings/profile`)).toBe(`${U}/freelancers/settings/profile`);
    expect(upworkProfileUrl('https://upwork.com.evil.example/freelancers/~01abcdef1234567890')).toBeNull();
    expect(upworkProfileUrl(`${U}/jobs/~01abcdef1234567890`)).toBeNull();
    expect(upworkProfileState(F.upworkProfileEditor, `${U}/freelancers/~01abcdef1234567890`)).toBe('editor');
    expect(upworkProfileState(F.upworkProfilePublic, `${U}/freelancers/~01ffffffffffffffff`)).toBe('not-owner');
    expect(upworkProfileState('<html><body>Log in</body></html>', `${U}/ab/account-security/login`)).toBe('login');
    expect(upworkProfileState('<html><body><h1>Something new</h1></body></html>', `${U}/freelancers/~01abcdef1234567890`)).toBe('unknown');
    expect(profileSaveError('<div role="alert">Title must be at least 5 characters</div>')).toMatch(/at least 5/);
    expect(profileSaveError(F.upworkProfileEditor)).toBeNull();
  });

  it('Fiverr: profile link and own-page detection', () => {
    expect(parseFiverrProfileUrl('https://www.fiverr.com/rina_dev')).toBe('rina_dev');
    expect(parseFiverrProfileUrl('https://www.fiverr.com/users/rina_dev')).toBe('rina_dev');
    expect(parseFiverrProfileUrl('https://www.fiverr.com/rina_dev/react-gig')).toBeNull();
    expect(parseFiverrProfileUrl('https://www.fiverr.com/login')).toBeNull();
    expect(parseFiverrProfileUrl('http://www.fiverr.com/rina_dev')).toBeNull();
    expect(sellerProfileState(F.fiverrProfileOwn, 'https://www.fiverr.com/rina_dev')).toBe('editor');
    expect(sellerProfileState(F.fiverrProfileOther, 'https://www.fiverr.com/someone')).toBe('not-owner');
    expect(sellerProfileState('<html><body></body></html>', 'https://www.fiverr.com/login')).toBe('login');
  });
});

describe('onSite', () => {
  it('accepts https on the domain or its subdomains only', () => {
    expect(onSite('https://www.upwork.com/x', 'upwork.com')).toBeTruthy();
    expect(onSite('https://upwork.com/x', 'upwork.com')).toBeTruthy();
    expect(onSite('https://upwork.com.evil.example/x', 'upwork.com')).toBeNull();
    expect(onSite('https://notupwork.com/x', 'upwork.com')).toBeNull();
    expect(onSite('http://www.upwork.com/x', 'upwork.com')).toBeNull();
    expect(onSite('javascript:alert(1)', 'upwork.com')).toBeNull();
  });
});
