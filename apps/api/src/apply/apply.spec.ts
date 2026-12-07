import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sample } from '../cv/cv.fixture';
import { resumeHtml } from './resume';
import { byHandMessage, checkCancel, checkEnqueue, planFields, profileFrom, siteFor, unansweredMessage } from './rules';
import { ashby } from './sites/ashby';
import { detectChallengeHtml, type FormField } from './sites/common';
import { greenhouse } from './sites/greenhouse';
import { lever } from './sites/lever';
import { workable } from './sites/workable';
import { PlaywrightSubmitter, sandboxOrigin, sandboxUrl } from './playwright.submitter';

const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', `${n}.html`), 'utf8');
const field = (label: string, kind: FormField['kind'] = 'text', required = true, options: FormField['options'] = []): FormField => ({ label, kind, required, selector: `#${label.replace(/\W/g, '')}`, options });

describe('siteFor: supported ATS URLs', () => {
  it.each([
    ['https://boards.greenhouse.io/figma/jobs/5426468004?gh_jid=5426468004', 'GREENHOUSE', 'https://job-boards.greenhouse.io/figma/jobs/5426468004'],
    ['https://job-boards.greenhouse.io/gitlab/jobs/8771512002', 'GREENHOUSE', 'https://job-boards.greenhouse.io/gitlab/jobs/8771512002'],
    ['https://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f', 'LEVER', 'https://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f/apply'],
    ['https://jobs.lever.co/spotify/A7434F24-4A92-4771-9A5E-82D3F73DA02F/apply', 'LEVER', 'https://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f/apply'],
    ['https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245', 'ASHBY', 'https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245/application'],
    ['https://apply.workable.com/blueground/j/DF694D45CA/', 'WORKABLE', 'https://apply.workable.com/blueground/j/DF694D45CA/apply/'],
    ['https://apply.workable.com/j/DF694D45CA', 'WORKABLE', 'https://apply.workable.com/j/DF694D45CA/apply/'],
  ])('%s', (url, site, apply) => {
    expect(siteFor(url)).toMatchObject({ site: { site }, applyUrl: apply });
  });

  it.each([
    'https://www.linkedin.com/jobs/view/123', 'https://jobs.bdjobs.com/jobdetails.asp?id=1', 'https://careers.airbnb.com/positions/8365363?gh_jid=8365363',
    'http://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f', // not https
    'https://jobs.lever.co.evil.test/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f', 'https://evil.test/jobs.lever.co/x/y',
    'https://user@jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245',
    'https://job-boards.greenhouse.io/gitlab', 'https://job-boards.greenhouse.io/gitlab/jobs/abc', 'https://jobs.lever.co/spotify',
    'https://jobs.ashbyhq.com/ramp', 'https://apply.workable.com/blueground/', 'javascript:alert(1)', '', null,
  ])('rejects %s', (url) => {
    expect(siteFor(url as string | null)).toBeNull();
  });
});

describe('profileFrom: CV basics only', () => {
  it('splits the name and normalises links', () => {
    const p = profileFrom(sample());
    expect(p).toMatchObject({
      fullName: 'Ayesha Rahman', firstName: 'Ayesha', lastName: 'Rahman', email: 'ayesha@mail.test', phone: '+880 1711 223344', location: 'Dhaka',
      linkedin: 'https://linkedin.com/in/ayesha', github: '', currentCompany: 'bKash',
    });
  });
  it('leaves missing facts empty instead of inventing them', () => {
    const p = profileFrom({ basics: { name: 'Cher', email: 'c@x.test' } });
    expect(p).toMatchObject({ firstName: 'Cher', lastName: '', phone: '', linkedin: '', location: '', currentCompany: '' });
  });
});

describe('planFields', () => {
  const p = profileFrom(sample());
  it('maps the standard questions and uploads the resume', () => {
    const plan = planFields([
      field('First Name'), field('Last Name'), field('Email'), field('Phone', 'text', false), field('LinkedIn Profile', 'text', false),
      field('Resume/CV', 'file'), field('Cover Letter', 'textarea', false), field('Current location', 'combobox'),
    ], p, 'Dear team');
    expect(plan.unanswered).toEqual([]);
    expect(plan.fills.map((f) => [f.label, 'value' in f ? f.value : f.kind])).toEqual([
      ['First Name', 'Ayesha'], ['Last Name', 'Rahman'], ['Email', 'ayesha@mail.test'], ['Phone', '+880 1711 223344'],
      ['LinkedIn Profile', 'https://linkedin.com/in/ayesha'], ['Resume/CV', 'file'], ['Cover Letter', 'Dear team'], ['Current location', 'Dhaka'],
    ]);
  });

  it('never answers custom questions: required ones become questions for the user, optional ones stay blank', () => {
    const plan = planFields([
      field('Email'), field('Will you require visa sponsorship?', 'select', true, [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }]),
      field('Desired salary'), field('How did you hear about us?', 'text', false), field('GitHub URL', 'text', true),
    ], p, 'x');
    expect(plan.unanswered).toEqual(['Will you require visa sponsorship?', 'Desired salary', 'GitHub URL (no GitHub URL in your CV)']);
    expect(plan.fills.map((f) => f.label)).toEqual(['Email']);
  });

  // Seen on a live Workable form: links asked in a textarea, and a location question with a second question attached.
  it('fills link questions asked in a textarea, but not a question bundled with another one', () => {
    const plan = planFields([
      field('Please share a direct link to your LinkedIn profile.', 'textarea'),
      field('What is your current location? Are you willing to relocate?'),
      // Live Greenhouse: this once matched "current location" and would have been answered with the city.
      field('Will you now or in the future require sponsorship for a visa to remain in your current location?', 'combobox'),
    ], p, 'x');
    expect(plan.fills.map((f) => [f.label, 'value' in f ? f.value : f.kind])).toEqual([['Please share a direct link to your LinkedIn profile.', 'https://linkedin.com/in/ayesha']]);
    expect(plan.unanswered).toHaveLength(2);
  });

  it('declines voluntary EEO questions when it can, else leaves them blank; never ticks marketing consent', () => {
    const plan = planFields([
      field('What best describes your gender?', 'radio', false, [{ label: 'Woman', value: 'w' }, { label: 'Prefer not to disclose', value: 'd', selector: '#d' }]),
      field('Veteran Status', 'combobox', false),
      field('Spotify has my consent to contact me about future job opportunities.', 'checkbox', false, [{ label: 'yes', value: '1' }]),
      field('I acknowledge the privacy policy', 'checkbox', true, [{ label: 'I agree', value: '1' }]),
    ], p, 'x');
    expect(plan.unanswered).toEqual([]);
    expect(plan.fills).toEqual([
      expect.objectContaining({ kind: 'option', optionLabel: 'Prefer not to disclose', selector: '#d' }),
      expect.objectContaining({ kind: 'check', label: 'I acknowledge the privacy policy' }),
    ]);
  });

  it('a required EEO question without a decline option is left to the user', () => {
    expect(planFields([field('Race/Ethnicity', 'select', true, [{ label: 'Asian', value: 'a' }])], p, 'x').unanswered).toEqual(['Race/Ethnicity (voluntary self-identification)']);
  });

  it('lists the questions and the link in the message', () => {
    const m = unansweredMessage(['Desired salary'], 'https://jobs.lever.co/x/y/apply');
    expect(m).toMatch(/• Desired salary/);
    expect(m).toMatch(/Apply by hand: https:\/\/jobs\.lever\.co\/x\/y\/apply/);
  });
});

describe('site scanners on real public application pages', () => {
  const p = profileFrom(sample());
  it('Greenhouse (GitLab): standard fields map, custom required questions are asked', () => {
    const f = greenhouse.scan(fixture('greenhouse'));
    expect(f.find((x) => x.label === 'First Name')).toMatchObject({ required: true, selector: '[id="first_name"]' });
    expect(f.find((x) => x.label === 'Resume/CV')).toMatchObject({ kind: 'file', required: true, selector: '[id="resume"]' });
    const plan = planFields(f, p, 'Dear GitLab');
    expect(plan.unanswered).toEqual(expect.arrayContaining(['What is your current country of residence?', 'Have you previously worked at or consulted for GitLab?']));
    expect(plan.unanswered.some((q) => /gender|veteran|hispanic/i.test(q))).toBe(false);
    expect(plan.fills.map((x) => x.label)).toEqual(expect.arrayContaining(['First Name', 'Last Name', 'Email', 'Phone', 'LinkedIn Profile', 'Resume/CV', 'Cover Letter']));
  });

  it('Lever (Spotify): name/email/location/org/urls by name, EEO surveys declined, marketing consent untouched', () => {
    const f = lever.scan(fixture('lever'));
    expect(f.find((x) => x.label === 'Full name')).toMatchObject({ selector: '[name="name"]', required: true });
    expect(f.find((x) => x.label === 'LinkedIn URL')).toMatchObject({ selector: '[name="urls[LinkedIn]"]', required: false });
    const plan = planFields(f, p, 'x');
    expect(plan.fills.find((x) => x.label === 'Current company')).toMatchObject({ value: 'bKash' });
    expect(plan.fills.filter((x) => x.kind === 'option').every((x) => x.kind === 'option' && /prefer not|choose not/i.test(x.optionLabel))).toBe(true);
    expect(plan.fills.some((x) => /consent/i.test(x.label))).toBe(false);
    expect(plan.unanswered).toEqual(expect.arrayContaining(['Have you ever been previously employed by Spotify?', 'What is your graduation season?']));
  });

  it('Ashby (Ramp): system fields by id, yes/no questions are asked, never answered', () => {
    const f = ashby.scan(fixture('ashby'));
    expect(f.find((x) => x.label === 'Email')).toMatchObject({ selector: '[id="_systemfield_email"]' });
    expect(f.find((x) => x.label === 'Resume')).toMatchObject({ kind: 'file', required: true });
    const plan = planFields(f, p, 'x');
    expect(plan.unanswered).toEqual(expect.arrayContaining(['Do you have a minimum of 7 years of experience building software?']));
    expect(plan.fills.map((x) => x.label)).toEqual(expect.arrayContaining(['Legal Name', 'Email', 'Phone', 'Resume', 'LinkedIn Profile']));
  });

  it('Workable (Blueground): first/last/email and resume map, the yes/no and salary questions are asked', () => {
    const f = workable.scan(fixture('workable'));
    expect(f.find((x) => x.label === 'Resume')).toMatchObject({ kind: 'file', selector: 'input[type=file][data-ui="resume"]' });
    const plan = planFields(f, p, 'x');
    expect(plan.fills.map((x) => x.label)).toEqual(expect.arrayContaining(['First name', 'Last name', 'Email', 'Resume', 'Cover letter']));
    expect(plan.fills.some((x) => x.label === 'Photo')).toBe(false);
    expect(plan.unanswered).toEqual(expect.arrayContaining(["Do you have a valid driver's license?", 'What are your desired salary expectations excluding bonuses?']));
  });

  it('the always-present invisible captcha widgets are not a challenge; a visible one is', () => {
    for (const n of ['greenhouse', 'lever', 'ashby', 'workable']) expect(detectChallengeHtml(fixture(n))).toBeNull();
    expect(detectChallengeHtml('<html><body><iframe title="Main content of the hCaptcha challenge" src="https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html#frame=challenge"></iframe></body></html>')).toMatchObject({ kind: 'captcha' });
    expect(detectChallengeHtml('<html><head><title>Just a moment...</title></head><body></body></html>')).toMatchObject({ kind: 'cloudflare' });
    expect(detectChallengeHtml('<html><body>Please verify you are a human</body></html>')).toMatchObject({ kind: 'human-check' });
  });

  it('confirmation pages are recognised', () => {
    expect(lever.confirmation('<body><h3>Application submitted!</h3></body>', 'https://jobs.lever.co/x/y/thanks')).toMatch(/Application submitted/);
    expect(greenhouse.confirmation('<body><h1>Thank you for applying.</h1></body>', 'https://job-boards.greenhouse.io/x/jobs/1/confirmation')).toMatch(/Thank you/);
    expect(ashby.confirmation('<body><p>Your application was successfully submitted.</p></body>', '')).toBeTruthy();
    expect(workable.confirmation('<body>Thanks for applying to Blueground</body>', '')).toBeTruthy();
    expect(greenhouse.confirmation(fixture('greenhouse'), 'https://job-boards.greenhouse.io/gitlab/jobs/8771512002')).toBeNull();
  });
});

describe('state rules', () => {
  it('only approvers may queue, only APPROVED, never twice or after DONE', () => {
    expect(checkEnqueue({ status: 'APPROVED', submitState: null }, 'ADMIN')).toEqual({ ok: true });
    expect(checkEnqueue({ status: 'APPROVED', submitState: 'NEEDS_USER' }, 'OWNER')).toEqual({ ok: true });
    expect(checkEnqueue({ status: 'APPROVED', submitState: 'FAILED' }, 'OWNER')).toEqual({ ok: true });
    expect(checkEnqueue({ status: 'APPROVED', submitState: null }, 'MEMBER')).toMatchObject({ ok: false, status: 403 });
    expect(checkEnqueue({ status: 'PENDING_APPROVAL', submitState: null }, 'ADMIN')).toMatchObject({ ok: false, status: 400 });
    expect(checkEnqueue({ status: 'DRAFT', submitState: null }, 'OWNER')).toMatchObject({ ok: false, status: 400 });
    expect(checkEnqueue({ status: 'APPROVED', submitState: 'DONE' }, 'OWNER')).toMatchObject({ ok: false, status: 409 });
    expect(checkEnqueue({ status: 'APPROVED', submitState: 'RUNNING' }, 'OWNER')).toMatchObject({ ok: false, status: 409 });
    expect(checkEnqueue({ status: 'APPROVED', submitState: 'QUEUED' }, 'OWNER')).toMatchObject({ ok: false, status: 409 });
  });
  it('cancel only while queued, approvers only', () => {
    expect(checkCancel({ submitState: 'QUEUED' }, 'ADMIN')).toEqual({ ok: true });
    expect(checkCancel({ submitState: 'RUNNING' }, 'ADMIN')).toMatchObject({ ok: false, status: 409 });
    expect(checkCancel({ submitState: 'QUEUED' }, 'MEMBER')).toMatchObject({ ok: false, status: 403 });
  });
});

describe('PlaywrightSubmitter without a browser', () => {
  const input = { applicationId: 'a1', jobTitle: 'Dev', company: 'Co', cv: sample(), coverLetter: 'Hello' };
  it('unknown hosts and LinkedIn go to the user without launching anything', async () => {
    const s = new PlaywrightSubmitter();
    await expect(s.submit({ ...input, jobUrl: 'https://www.linkedin.com/jobs/view/1' })).resolves.toEqual({ status: 'NEEDS_USER', message: byHandMessage('https://www.linkedin.com/jobs/view/1') });
    await expect(s.submit({ ...input, jobUrl: null })).resolves.toMatchObject({ status: 'NEEDS_USER', message: expect.stringMatching(/no link/) });
    expect(byHandMessage('https://x.test/j')).toMatch(/Greenhouse, Lever, Ashby, Workable.*Apply by hand: https:\/\/x\.test\/j/);
  });
  it('never opens a browser under NODE_ENV=test', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      await expect(new PlaywrightSubmitter().submit({ ...input, jobUrl: 'https://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f' }))
        .resolves.toMatchObject({ status: 'NEEDS_USER', message: expect.stringMatching(/disabled in tests/) });
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

describe('APPLY_SANDBOX_URL (local testing only)', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });
  it('only a localhost http origin, never in production', () => {
    const at = (url: string | undefined, nodeEnv = 'development') => { process.env.APPLY_SANDBOX_URL = url; process.env.NODE_ENV = nodeEnv; return sandboxOrigin(); };
    expect(at('http://localhost:4600/x')).toBe('http://localhost:4600');
    expect(at('http://127.0.0.1:4600')).toBe('http://127.0.0.1:4600');
    expect(at('http://localhost:4600', 'production')).toBeNull();
    expect(at('https://evil.test')).toBeNull();
    expect(at('http://localhost.evil.test:4600')).toBeNull();
    expect(at('not a url')).toBeNull();
    delete process.env.APPLY_SANDBOX_URL;
    expect(sandboxOrigin()).toBeNull();
  });
  it('maps the job URL under the sandbox', () => {
    expect(sandboxUrl('http://localhost:4600', lever, 'https://jobs.lever.co/acme/abc/apply?x=1')).toBe('http://localhost:4600/lever/jobs.lever.co/acme/abc/apply?x=1');
  });
});

describe('resumeHtml', () => {
  it('escapes CV text and includes the facts', () => {
    const cv = sample();
    cv.summary = '<script>alert(1)</script> builder';
    const html = resumeHtml(cv);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Ayesha Rahman');
    expect(html).toContain('bKash');
  });
});
