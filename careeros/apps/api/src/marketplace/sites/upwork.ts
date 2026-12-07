// Upwork: every URL and selector lives here. Selectors prefer roles, labels and visible text, then the site's own
// data-test/data-qa hooks. Only the public job-tile markup was checked against a real page (fixtures/upwork-public-jobs.html);
// the login, logged-in search and proposal selectors are UNVERIFIED until the user's first real run.
import type { Page } from 'playwright-core';
import {
  AmbiguousSubmitError, detectChallengeHtml, firstVisible, loginStepHtml, NeedsUserError, onSite, pageChallenge, pause, shot,
  type LoginHelpers, type LoginStep, type ProposalPayload, type SiteModule, type SubmitResult, type UpworkJob, type UpworkProfilePayload,
} from './common';
import { closest, find, findAll, hook, parseHtml, textOf, type El } from './html';

export const UPWORK = {
  home: 'https://www.upwork.com/',
  login: 'https://www.upwork.com/ab/account-security/login',
  /** Redirects to the login page when signed out. */
  loggedInProbe: 'https://www.upwork.com/nx/find-work/',
  search: (q: string) => `https://www.upwork.com/nx/search/jobs/?${new URLSearchParams({ q, sort: 'recency' })}`,
  apply: (jobId: string) => `https://www.upwork.com/ab/proposals/job/${jobId}/apply/`,
  job: (jobId: string) => `https://www.upwork.com/jobs/${jobId}`,
  /** Redirects a signed-in freelancer to their own profile (/freelancers/~…), where each section has an edit pencil. */
  profile: 'https://www.upwork.com/freelancers/settings/profile',
};

/** Own profile links only: https on upwork.com, /freelancers/~<id> or the settings redirect. */
export function upworkProfileUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const u = onSite(raw, 'upwork.com');
  if (!u) return null;
  return /^\/freelancers\/(~0[0-9a-z]{8,40}|settings\/profile)\/?$/i.test(u.pathname) ? `https://www.upwork.com${u.pathname}` : null;
}

/** Upwork's job ciphertext: "~01…" / "~02…" in every job URL form (/jobs/Title_~02…, /freelance-jobs/apply/…_~02…, /details/~02…). */
export function upworkJobId(url: string): string | null {
  return url.match(/~0[0-9a-z]{8,40}/i)?.[0].toLowerCase() ?? null;
}

const isLoginUrl = (url: string) => /\/ab\/account-security\/(login|device-authorization)|\/login(\?|$)/i.test(url);
const LOGGED_IN_PATH = /upwork\.com\/(nx\/(find-work|search|proposals|my-|wm|messages|plans)|ab\/proposals|freelancers\/settings|ab\/messages)/i;

/**
 * Signed-in check from the page itself, without navigating (safe to poll while the user types).
 * Signed-out Upwork pages always link to the login page; signed-in ones live under known app paths.
 */
export function upworkLooksLoggedIn(html: string, url: string): boolean {
  if (isLoginUrl(url) || /signup/i.test(url) || !/^https:\/\/([\w-]+\.)*upwork\.com\//i.test(url)) return false;
  const root = parseHtml(html);
  if (find(root, (e) => e.tag === 'a' && /\/ab\/account-security\/login/i.test(e.attrs.href ?? ''))) return false;
  return LOGGED_IN_PATH.test(url) || !!find(root, (e) => e.tag === 'a' && /\/ab\/account-security\/logout|logout/i.test(e.attrs.href ?? ''));
}

/** Which step of the login flow this page is. */
export function upworkLoginStep(html: string, url: string): LoginStep {
  if (upworkLooksLoggedIn(html, url)) return 'logged-in';
  const root = parseHtml(html);
  const generic = loginStepHtml(html);
  if (generic === 'bad-credentials') return generic;
  if (find(root, (e) => e.attrs.id === 'login_password' || e.attrs.name === 'login[password]')) return 'password';
  if (find(root, (e) => e.attrs.id === 'login_username' || e.attrs.name === 'login[username]')) return 'username';
  if (find(root, (e) => /deviceAuthOtp|otp/i.test(e.attrs.id ?? '') || e.attrs.autocomplete === 'one-time-code')) return 'email-code';
  if (find(root, (e) => /securityQuestion|login_answer/i.test(e.attrs.id ?? ''))) return 'unknown-2fa';
  return generic;
}

const MONEY = /(?:Hourly:?\s*)?\$[\d,.]+(?:\s*[-–]\s*\$[\d,.]+)?(?:\s*\/hr)?|Est\. budget:?\s*\$[\d,.]+/i;
const POSTED = /Posted\s+(?:on\s+)?([^‐\n|]{1,40}?(?:ago|yesterday|\d{4}|today))/i;
const isTile = (e: El) =>
  e.tag === 'article' || hook(e, /^job-?tile$|JobTile|job-tile-list-item/i) || /(^|\s)job-tile(\s|$)/.test(e.attrs.class ?? '');

/**
 * Job tiles from a search or category page. Anchors to a job URL define the jobs; their tile gives budget, posted and
 * snippet. Unknown pieces are null, never guessed. Duplicate anchors (title + "see more") collapse by job id.
 */
export function parseUpworkSearch(html: string, base = 'https://www.upwork.com'): UpworkJob[] {
  const root = parseHtml(html);
  const seen = new Map<string, UpworkJob>();
  const anchors = findAll(root, (e) => e.tag === 'a' && !!e.attrs.href && /\/(jobs|freelance-jobs\/apply|details)\/[^"]*~0/i.test(e.attrs.href));
  for (const a of anchors) {
    let url: URL;
    try { url = new URL(a.attrs.href, base); } catch { continue; }
    if (!onSite(url.href, 'upwork.com')) continue;
    const id = upworkJobId(url.pathname);
    const title = textOf(a);
    if (!id || seen.has(id) || title.length < 3) continue;
    const tile = closest(a, isTile) ?? a.parent ?? a;
    const desc = find(tile, (e) => hook(e, /job-?description|JobDescription|UpCLineClamp/i) || /job-description/.test(e.attrs.class ?? ''));
    const text = textOf(tile);
    const budgetEl = find(tile, (e) => hook(e, /^(budget|is-fixed-price|job-type-label|fixed-price)$/i));
    const money = text.match(MONEY)?.[0] ?? null;
    const kind = /fixed[- ]price/i.test(text) ? 'Fixed-price' : /hourly/i.test(text) ? 'Hourly' : null;
    const budget = money ? (kind && !money.toLowerCase().includes(kind.toLowerCase().slice(0, 5)) ? `${money} (${kind})` : money) : (budgetEl ? textOf(budgetEl) : kind);
    const postedEl = find(tile, (e) => hook(e, /job-pub(li|il)shed-date|posted-on/i));
    seen.set(id, {
      externalId: id,
      url: `https://www.upwork.com/jobs/${id}`,
      title: title.slice(0, 200),
      budget: budget?.slice(0, 80) ?? null,
      snippet: (textOf(desc) || text).slice(0, 4000),
      posted: (postedEl ? textOf(postedEl).replace(/^Posted\s+/i, '') : text.match(POSTED)?.[1]?.trim() ?? null)?.slice(0, 60) ?? null,
    });
  }
  return [...seen.values()];
}

/** "2 hours ago" / "yesterday" / "Dec 3, 2026" -> Date, relative to `now`. Null when unclear. */
export function postedToDate(posted: string | null, now = new Date()): Date | null {
  if (!posted) return null;
  const p = posted.toLowerCase().trim();
  if (/just now|today/.test(p)) return now;
  if (/yesterday/.test(p)) return new Date(now.getTime() - 86_400_000);
  const m = p.match(/(\d+)\s*(minute|hour|day|week|month)s?\s+ago/);
  if (m) {
    const unit = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 }[m[2] as 'minute'];
    return new Date(now.getTime() - Number(m[1]) * unit);
  }
  const d = new Date(posted);
  return isNaN(+d) ? null : d;
}

export type ProposalPageState = 'form' | 'already-submitted' | 'unavailable' | 'login' | 'unknown';

/** The apply page before we touch anything. */
export function proposalPageState(html: string, url: string): ProposalPageState {
  if (isLoginUrl(url)) return 'login';
  const root = parseHtml(html);
  const text = textOf(find(root, (e) => e.tag === 'body'));
  if (/already (submitted|applied|sent) (a )?proposal|you have already (submitted|applied)|view proposal/i.test(text) && !/cover letter/i.test(text)) return 'already-submitted';
  if (/job is no longer available|this job (is )?(closed|private)|no longer accepting proposals|not enough connects|buy connects/i.test(text)) return 'unavailable';
  const hasCover = findAll(root, (e) => e.tag === 'textarea').some((t) => /cover.?letter/i.test(`${t.attrs['aria-label'] ?? ''} ${t.attrs['aria-labelledby'] ?? ''} ${t.attrs.id ?? ''} ${t.attrs.name ?? ''}`))
    || /cover letter/i.test(text) && !!find(root, (e) => e.tag === 'textarea');
  return hasCover ? 'form' : 'unknown';
}

/** After clicking submit: did Upwork confirm it? */
export function proposalSubmitted(html: string, url: string): boolean {
  if (/\/(ab\/)?proposals\/(?!job\/[^/]+\/apply)[^?#]+/i.test(url) && !/apply\/?(\?|$)/i.test(url)) return true;
  const text = textOf(find(parseHtml(html), (e) => e.tag === 'body'));
  return /your proposal (was|has been) (submitted|sent)|proposal submitted/i.test(text);
}

export type ProfilePageState = 'editor' | 'login' | 'not-owner' | 'unknown';

/** Own profile page in edit mode: edit buttons for the sections we change. A public view of someone else has none. */
export function upworkProfileState(html: string, url: string): ProfilePageState {
  if (isLoginUrl(url)) return 'login';
  const root = parseHtml(html);
  const label = (e: El) => `${e.attrs['aria-label'] ?? ''} ${e.attrs.title ?? ''} ${textOf(e)}`;
  const edits = findAll(root, (e) => e.tag === 'button' && /\bedit\b/i.test(label(e)));
  if (edits.some((e) => /title|overview|description|skills|hourly rate/i.test(label(e)))) return 'editor';
  const text = textOf(find(root, (e) => e.tag === 'body'));
  if (/\/freelancers\/~/i.test(url) && /(hire|invite to job|send message)/i.test(text)) return 'not-owner';
  return 'unknown';
}

/** After Save in a profile dialog: the dialog closed with no inline error. */
export function profileSaveError(html: string): string | null {
  const root = parseHtml(html);
  const err = find(root, (e) => (e.attrs.role === 'alert' || /\b(error|invalid)\b/i.test(e.attrs.class ?? '')) && textOf(e).trim().length > 3);
  return err ? textOf(err).trim().slice(0, 200) : null;
}

async function requireNoChallenge(page: Page) {
  const c = await pageChallenge(page);
  if (c) throw new NeedsUserError(c.message, await shot(page));
}

export const upwork: SiteModule & {
  searchJobs(page: Page, query: string): Promise<UpworkJob[]>;
  submitProposal(page: Page, p: ProposalPayload): Promise<SubmitResult>;
  updateProfile(page: Page, p: UpworkProfilePayload): Promise<SubmitResult>;
} = {
  site: 'UPWORK',
  domain: 'upwork.com',
  homeUrl: UPWORK.home,
  loginUrl: UPWORK.login,
  looksLoggedIn: upworkLooksLoggedIn,

  async detectChallenge(page) {
    return detectChallengeHtml(await page.content().catch(() => ''), page.url());
  },

  async isLoggedIn(page) {
    if (!/upwork\.com\/nx\//.test(page.url())) await page.goto(UPWORK.loggedInProbe, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    if (await pageChallenge(page)) return false;
    return upworkLoginStep(await page.content(), page.url()) === 'logged-in';
  },

  async login(page, h) {
    const since = new Date();
    await page.goto(UPWORK.login, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    for (let i = 0; i < 6; i++) {
      await requireNoChallenge(page);
      const step = upworkLoginStep(await page.content(), page.url());
      if (step === 'logged-in') return;
      const creds = h.credentials();
      if (step === 'username') {
        if (!creds) throw new NeedsUserError('No Upwork password is saved. Use "Connect via browser" to sign in yourself.', await shot(page));
        const field = await firstVisible(page, [page.locator('#login_username'), page.getByLabel(/username or email/i), page.getByRole('textbox', { name: /username|email/i })]);
        if (!field) throw new NeedsUserError('The Upwork sign-in page looks different than expected. Sign in with "Open browser to fix".', await shot(page));
        await field.fill(creds.username);
        await pause(page, 800);
        await (await firstVisible(page, [page.locator('#login_password_continue'), page.getByRole('button', { name: /^continue/i })]))?.click();
      } else if (step === 'password') {
        if (!creds) throw new NeedsUserError('No Upwork password is saved. Use "Connect via browser" to sign in yourself.', await shot(page));
        const field = await firstVisible(page, [page.locator('#login_password'), page.getByLabel(/^password/i)]);
        if (!field) throw new NeedsUserError('The Upwork password step looks different than expected. Sign in with "Open browser to fix".', await shot(page));
        await field.fill(creds.password);
        await pause(page, 800);
        await (await firstVisible(page, [page.locator('#login_control_continue'), page.getByRole('button', { name: /log in|sign in|continue/i })]))?.click();
      } else if (step === 'email-code') {
        const v = await h.waitForCode(since);
        if (!v) throw new NeedsUserError('Upwork asked for an email verification code and none arrived in Gmail. Connect Gmail, or enter the code in the browser window ("Open browser to fix").', await shot(page));
        if ('link' in v) {
          if (!onSite(v.link, 'upwork.com')) throw new NeedsUserError('The verification link was not on upwork.com, so it was not opened.', await shot(page));
          await page.goto(v.link, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        } else {
          const field = await firstVisible(page, [page.locator('#deviceAuthOtp_otp'), page.locator('input[autocomplete="one-time-code"]'), page.getByLabel(/code/i)]);
          if (!field) throw new NeedsUserError('Upwork asked for a code but the code field was not recognised. Enter it in the browser window.', await shot(page));
          await field.fill(v.code);
          await pause(page, 800);
          await (await firstVisible(page, [page.getByRole('button', { name: /verify|continue|submit/i })]))?.click();
        }
      } else if (step === 'bad-credentials') {
        throw new NeedsUserError('Upwork rejected the saved username or password. Update it on the Profiles page, or sign in with "Open browser to fix".', await shot(page));
      } else if (step === 'unknown-2fa') {
        throw new NeedsUserError('Upwork asked for a second factor this agent does not handle (authenticator, security question or SMS). Complete it in the browser window.', await shot(page));
      } else {
        throw new NeedsUserError('The Upwork sign-in page looks different than expected. Sign in with "Open browser to fix".', await shot(page));
      }
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      await pause(page);
    }
    throw new NeedsUserError('Upwork sign-in did not finish. Sign in with "Open browser to fix".', await shot(page));
  },

  async searchJobs(page, query) {
    await page.goto(UPWORK.search(query), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await requireNoChallenge(page);
    if (isLoginUrl(page.url())) throw new NeedsUserError('The Upwork session expired. Use "Connect via browser" to sign in again.', await shot(page));
    // Tiles render client-side; wait for any job link (or give up and parse what is there).
    await page.locator('a[href*="~0"]').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    await pause(page);
    const jobs = parseUpworkSearch(await page.content());
    if (!jobs.length) {
      const text = await page.locator('body').innerText().catch(() => '');
      if (!/no (jobs|results) found|try different keywords/i.test(text)) throw new NeedsUserError('The Upwork search page looks different than expected, so no jobs were read.', await shot(page));
    }
    return jobs;
  },

  async submitProposal(page, p) {
    const id = upworkJobId(p.jobUrl);
    if (!id || !onSite(p.jobUrl, 'upwork.com')) throw new NeedsUserError('This proposal has no valid Upwork job link.');
    await page.goto(UPWORK.apply(id), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await requireNoChallenge(page);
    await page.locator('textarea').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    await pause(page);
    const state = proposalPageState(await page.content(), page.url());
    if (state === 'already-submitted') return { url: page.url(), alreadySubmitted: true, note: 'Upwork shows a proposal for this job already exists, so nothing new was sent.' };
    if (state === 'login') throw new NeedsUserError('The Upwork session expired. Use "Connect via browser" to sign in again.', await shot(page));
    if (state === 'unavailable') throw new NeedsUserError('Upwork will not take a proposal for this job right now (closed, private, or not enough Connects).', await shot(page));
    if (state !== 'form') throw new NeedsUserError('The Upwork proposal page looks different than expected. Nothing was submitted.', await shot(page));

    const cover = await firstVisible(page, [page.getByLabel(/cover letter/i), page.locator('textarea[aria-labelledby*="cover" i]'), page.locator('textarea').first()]);
    if (!cover) throw new NeedsUserError('Could not find the cover letter box. Nothing was submitted.', await shot(page));
    await cover.fill(p.coverLetter);
    await pause(page, 1500);

    if (p.rate != null) {
      const rate = await firstVisible(page, [page.getByLabel(/hourly rate|^bid|total amount|your rate/i), page.locator('#step-rate')], 4000);
      if (!rate) throw new NeedsUserError('The proposal has a rate but the rate field was not found. Nothing was submitted.', await shot(page));
      await rate.fill(String(p.rate));
      await pause(page, 1000);
    }

    // Screening questions: every other visible textarea, in order. Unanswered ones stop the run.
    const all = page.locator('textarea');
    const extra: number[] = [];
    for (let i = 0; i < await all.count(); i++) {
      const t = all.nth(i);
      if (!(await t.isVisible().catch(() => false))) continue;
      if ((await t.inputValue().catch(() => '')) === p.coverLetter) continue;
      extra.push(i);
    }
    const answers = p.answers ?? [];
    if (extra.length > answers.length) {
      throw new NeedsUserError(`This job asks ${extra.length} screening question${extra.length === 1 ? '' : 's'}; the draft answers ${answers.length}. Add answers and approve again. Nothing was submitted.`, await shot(page));
    }
    for (const [k, i] of extra.entries()) {
      await all.nth(i).fill(answers[k]);
      await pause(page, 1000);
    }

    const submit = await firstVisible(page, [page.getByRole('button', { name: /send for \d+ connects|submit (a )?proposal|^submit$/i })], 6000);
    if (!submit) throw new NeedsUserError('Could not find the submit button. Nothing was submitted.', await shot(page));
    await requireNoChallenge(page);

    // From here on the outcome is uncertain: any failure means "check Upwork", never an automatic retry.
    try {
      await submit.click();
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        await page.waitForTimeout(1000);
        if (proposalSubmitted(await page.content(), page.url())) return { url: page.url() };
        if (await pageChallenge(page)) break;
      }
    } catch {
      /* fall through */
    }
    throw new AmbiguousSubmitError('Upwork did not confirm the proposal (a dialog, check or error appeared after Submit). Check your Upwork proposals before retrying.', await shot(page));
  },

  async updateProfile(page, p) {
    const start = upworkProfileUrl(p.profileUrl) ?? UPWORK.profile;
    await page.goto(start, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await requireNoChallenge(page);
    await page.getByRole('button', { name: /edit/i }).first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    await pause(page);
    const state = upworkProfileState(await page.content(), page.url());
    if (state === 'login') throw new NeedsUserError('The Upwork session expired. Use "Connect via browser" to sign in again.', await shot(page));
    if (state === 'not-owner') throw new NeedsUserError('Upwork opened a profile this account cannot edit. Check the profile link. Nothing was changed.', await shot(page));
    if (state !== 'editor') throw new NeedsUserError('The Upwork profile page looks different than expected. Nothing was changed.', await shot(page));

    // Each section is its own dialog and its own save. Before the first save nothing is public; after it, any doubt is "check Upwork".
    let saved = 0;
    const section = async (name: string, open: RegExp, fill: (dialog: ReturnType<Page['locator']>) => Promise<void>) => {
      const Err = saved ? AmbiguousSubmitError : NeedsUserError;
      const done = saved ? ' Earlier sections may already be saved: check your Upwork profile before retrying.' : ' Nothing was changed.';
      const btn = await firstVisible(page, [page.getByRole('button', { name: open })], 6000);
      if (!btn) throw new Err(`Could not find the edit button for the ${name}.${done}`, await shot(page));
      await btn.click();
      await pause(page, 1500);
      const dialog = page.getByRole('dialog').last();
      if (!(await dialog.isVisible().catch(() => false))) throw new Err(`The ${name} editor did not open.${done}`, await shot(page));
      await fill(dialog);
      await pause(page, 1000);
      const save = await firstVisible(page, [dialog.getByRole('button', { name: /^save$|save changes|^update$/i })], 4000);
      if (!save) throw new Err(`Could not find Save in the ${name} editor.${done}`, await shot(page));
      await requireNoChallenge(page);
      saved++;
      try {
        await save.click();
        await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
      } catch {
        throw new AmbiguousSubmitError(`Upwork did not confirm the ${name} change. Check your Upwork profile before retrying.`, await shot(page));
      }
      const why = profileSaveError(await page.content());
      if (why) throw new AmbiguousSubmitError(`Upwork showed a message after saving the ${name}: "${why}". Check your profile before retrying.`, await shot(page));
      await pause(page);
    };
    const field = async (name: string, candidates: ReturnType<Page['locator']>[], value: string) => {
      const box = await firstVisible(page, candidates, 4000);
      if (!box) throw new (saved ? AmbiguousSubmitError : NeedsUserError)(`The ${name} editor looks different than expected.${saved ? ' Earlier sections may already be saved.' : ' Nothing was changed.'}`, await shot(page));
      await box.fill(value);
    };

    if (p.title) await section('profile title', /edit (your )?title/i, (d) => field('title', [d.getByLabel(/title/i), d.getByRole('textbox').first()], p.title!));
    if (p.overview) await section('overview', /edit (your )?(overview|description)/i, (d) => field('overview', [d.getByLabel(/overview|description/i), d.locator('textarea').first()], p.overview!));
    if (p.hourlyRate != null) await section('hourly rate', /edit (your )?(hourly )?rate/i, (d) => field('hourly rate', [d.getByLabel(/hourly rate/i), d.locator('input[type="text"], input[type="number"]').first()], String(p.hourlyRate)));
    if (p.skills?.length) {
      await section('skills', /edit (your )?skills/i, async (d) => {
        const box = await firstVisible(page, [d.getByRole('combobox'), d.getByLabel(/skills/i)], 4000);
        if (!box) throw new (saved ? AmbiguousSubmitError : NeedsUserError)('The skills editor looks different than expected.', await shot(page));
        const remove = d.getByRole('button', { name: /^remove|delete|clear/i });
        for (let n = await remove.count(); n > 0; n--) { await remove.first().click().catch(() => undefined); await pause(page, 300); }
        for (const skill of p.skills!.slice(0, 15)) {
          await box.fill(skill);
          await pause(page, 1200);
          // Only Upwork's own suggestion is accepted, and only an exact (case-insensitive) match.
          const opt = page.getByRole('option', { name: new RegExp(`^${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).first();
          if (!(await opt.isVisible().catch(() => false))) {
            // The dialog is left unsaved, so the old skills stay as they were.
            throw new (saved ? AmbiguousSubmitError : NeedsUserError)(`Upwork has no skill named exactly "${skill}". Edit the skills and approve again.${saved ? ' Earlier sections may already be saved.' : ' Nothing was changed.'}`, await shot(page));
          }
          await opt.click();
          await pause(page, 500);
        }
      });
    }
    return { url: page.url().startsWith('https://www.upwork.com/freelancers/') ? page.url() : null, note: saved ? undefined : 'Nothing to change.' };
  },
};
