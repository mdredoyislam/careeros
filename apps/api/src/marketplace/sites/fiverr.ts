// Fiverr: every URL and selector lives here. Fiverr served a PerimeterX "human touch" challenge to our scraper
// (fixtures/fiverr-perimeterx.html), so the login and gig-editor selectors below are UNVERIFIED against a real
// logged-in page. They prefer roles/labels/text so small markup changes don't break them silently; anything
// unrecognised stops with NEEDS_USER instead of guessing.
import type { Page } from 'playwright-core';
import {
  AmbiguousSubmitError, detectChallengeHtml, firstVisible, loginStepHtml, NeedsUserError, onSite, pageChallenge, pause, shot,
  type FiverrProfilePayload, type GigPayload, type LoginHelpers, type LoginStep, type SiteModule, type SubmitResult,
} from './common';
import { find, findAll, parseHtml, textOf } from './html';

export const FIVERR = {
  home: 'https://www.fiverr.com/',
  login: 'https://www.fiverr.com/login',
  /** Seller dashboard: redirects to /login when signed out. */
  loggedInProbe: 'https://www.fiverr.com/seller_dashboard',
  /** Public seller page; the owner sees edit controls on it. */
  profile: (user: string) => `https://www.fiverr.com/${encodeURIComponent(user)}`,
  editGig: (user: string, slug: string) => `https://www.fiverr.com/users/${encodeURIComponent(user)}/manage_gigs/${encodeURIComponent(slug)}/edit?step=0&tab=general`,
};

/** Public gig URL (fiverr.com/<user>/<slug>) or the editor URL (…/users/<user>/manage_gigs/<slug>/edit) -> {user, slug}. */
export function parseGigUrl(raw: string): { user: string; slug: string } | null {
  const u = onSite(raw, 'fiverr.com');
  if (!u) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const ok = (s: string | undefined) => !!s && /^[a-z0-9_.-]{2,120}$/i.test(s);
  if (parts[0] === 'users' && parts[2] === 'manage_gigs' && ok(parts[1]) && ok(parts[3])) return { user: parts[1], slug: parts[3] };
  const reserved = new Set(['users', 'categories', 'search', 'gigs', 'login', 'join', 'inbox', 'seller_dashboard', 'pages', 'support', 'levels', 'cp']);
  if (parts.length === 2 && ok(parts[0]) && ok(parts[1]) && !reserved.has(parts[0])) return { user: parts[0], slug: parts[1] };
  return null;
}

/** fiverr.com/<user> (the seller's own public page) -> user. */
export function parseFiverrProfileUrl(raw: string | null | undefined): string | null {
  const u = raw ? onSite(raw, 'fiverr.com') : null;
  if (!u) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts[0] === 'users' && parts.length === 2) parts.shift();
  const reserved = new Set(['users', 'categories', 'search', 'gigs', 'login', 'join', 'inbox', 'seller_dashboard', 'pages', 'support', 'levels', 'cp']);
  return parts.length === 1 && /^[a-z0-9_.-]{2,120}$/i.test(parts[0]) && !reserved.has(parts[0].toLowerCase()) ? parts[0] : null;
}

const isLoginUrl = (url: string) => /fiverr\.com\/(login|join)(\/|\?|$)/i.test(url);

/** Signed-in check from the page itself, without navigating. Signed-out pages link to /login; signed-in ones to the inbox/dashboard. */
export function fiverrLooksLoggedIn(html: string, url: string): boolean {
  if (isLoginUrl(url) || !/^https:\/\/([\w-]+\.)*fiverr\.com\//i.test(url)) return false;
  const root = parseHtml(html);
  const hrefs = findAll(root, (e) => e.tag === 'a').map((a) => a.attrs.href ?? '');
  if (hrefs.some((h) => /^(https:\/\/www\.fiverr\.com)?\/login(\?|$)/i.test(h))) return false;
  return /fiverr\.com\/(seller_dashboard|users\/[^/]+\/manage_gigs|inbox)/i.test(url) || hrefs.some((h) => /\/(inbox|seller_dashboard)(\/|\?|$)/i.test(h));
}

export function fiverrLoginStep(html: string, url: string): LoginStep {
  if (fiverrLooksLoggedIn(html, url)) return 'logged-in';
  const root = parseHtml(html);
  const text = textOf(find(root, (e) => e.tag === 'body'));
  // Fiverr opens with a provider picker; "Continue with email/username" leads to the form.
  if (/continue with email/i.test(text) && !find(root, (e) => e.tag === 'input' && (e.attrs.type === 'password' || /identification|username|email/i.test(`${e.attrs.name ?? ''} ${e.attrs.id ?? ''}`)))) return 'username';
  return loginStepHtml(html);
}

export type GigEditorState = 'editor' | 'login' | 'not-owner' | 'unknown';

export function gigEditorState(html: string, url: string): GigEditorState {
  if (isLoginUrl(url)) return 'login';
  const root = parseHtml(html);
  const text = textOf(find(root, (e) => e.tag === 'body'));
  if (/page (was not|not) found|doesn'?t exist|you don'?t have (access|permission)/i.test(text)) return 'not-owner';
  const titleBox = find(root, (e) => (e.tag === 'textarea' || e.tag === 'input') && /gig.?title|title/i.test(`${e.attrs.name ?? ''} ${e.attrs.id ?? ''} ${e.attrs['aria-label'] ?? ''} ${e.attrs.placeholder ?? ''}`));
  return titleBox || /gig title/i.test(text) ? 'editor' : 'unknown';
}

export function gigSaved(html: string): boolean {
  return /(gig|changes) (has been |were |was )?(saved|updated)|successfully (saved|updated)/i.test(textOf(find(parseHtml(html), (e) => e.tag === 'body')));
}

export type SellerProfileState = 'editor' | 'login' | 'not-owner' | 'unknown';

/** Own seller page: an edit control for the description. Someone else's page offers "Contact me" instead. */
export function sellerProfileState(html: string, url: string): SellerProfileState {
  if (isLoginUrl(url)) return 'login';
  const root = parseHtml(html);
  const label = (e: { attrs: Record<string, string> }) => `${e.attrs['aria-label'] ?? ''} ${e.attrs.title ?? ''}`;
  const editable = findAll(root, (e) => (e.tag === 'button' || e.tag === 'a') && /edit (description|skills)/i.test(`${label(e)} ${textOf(e)}`));
  if (editable.length) return 'editor';
  const text = textOf(find(root, (e) => e.tag === 'body'));
  if (/page (was not|not) found|doesn'?t exist/i.test(text) || /contact me/i.test(text)) return 'not-owner';
  return 'unknown';
}

async function requireNoChallenge(page: Page) {
  const c = await pageChallenge(page);
  if (c) throw new NeedsUserError(c.message, await shot(page));
}

export const fiverr: SiteModule & {
  updateGig(page: Page, p: GigPayload): Promise<SubmitResult>;
  updateProfile(page: Page, p: FiverrProfilePayload): Promise<SubmitResult>;
} = {
  site: 'FIVERR',
  domain: 'fiverr.com',
  homeUrl: FIVERR.home,
  loginUrl: FIVERR.login,
  looksLoggedIn: fiverrLooksLoggedIn,

  async detectChallenge(page) {
    return detectChallengeHtml(await page.content().catch(() => ''), page.url());
  },

  async isLoggedIn(page) {
    if (!/fiverr\.com\/(seller_dashboard|users\/)/.test(page.url())) await page.goto(FIVERR.loggedInProbe, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    if (await pageChallenge(page)) return false;
    return fiverrLoginStep(await page.content(), page.url()) === 'logged-in';
  },

  async login(page, h: LoginHelpers) {
    const since = new Date();
    await page.goto(FIVERR.login, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    for (let i = 0; i < 6; i++) {
      await requireNoChallenge(page);
      const step = fiverrLoginStep(await page.content(), page.url());
      if (step === 'logged-in') return;
      const creds = h.credentials();
      if ((step === 'username' || step === 'password') && !creds) throw new NeedsUserError('No Fiverr password is saved. Use "Connect via browser" to sign in yourself.', await shot(page));
      if (step === 'username') {
        const pick = await firstVisible(page, [page.getByRole('button', { name: /continue with email|email\/username/i })], 2000);
        if (pick) { await pick.click(); await pause(page, 1200); continue; }
        const field = await firstVisible(page, [page.locator('input[name="identification"]'), page.getByLabel(/email or username|email|username/i), page.getByRole('textbox', { name: /email|username/i })]);
        if (!field) throw new NeedsUserError('The Fiverr sign-in page looks different than expected. Sign in with "Open browser to fix".', await shot(page));
        await field.fill(creds!.username);
        await pause(page, 800);
        // Some variants show the password field on the same form.
        const pw = await firstVisible(page, [page.locator('input[type="password"]')], 1500);
        if (pw) { await pw.fill(creds!.password); await pause(page, 800); }
        await (await firstVisible(page, [page.getByRole('button', { name: /^(continue|sign in|log in)$/i })]))?.click();
      } else if (step === 'password') {
        const field = await firstVisible(page, [page.locator('input[type="password"]'), page.getByLabel(/password/i)]);
        if (!field) throw new NeedsUserError('The Fiverr password step looks different than expected. Sign in with "Open browser to fix".', await shot(page));
        await field.fill(creds!.password);
        await pause(page, 800);
        await (await firstVisible(page, [page.getByRole('button', { name: /^(continue|sign in|log in)$/i })]))?.click();
      } else if (step === 'email-code') {
        const v = await h.waitForCode(since);
        if (!v) throw new NeedsUserError('Fiverr asked for an email verification code and none arrived in Gmail. Connect Gmail, or enter the code in the browser window ("Open browser to fix").', await shot(page));
        if ('link' in v) {
          if (!onSite(v.link, 'fiverr.com')) throw new NeedsUserError('The verification link was not on fiverr.com, so it was not opened.', await shot(page));
          await page.goto(v.link, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        } else {
          const field = await firstVisible(page, [page.locator('input[autocomplete="one-time-code"]'), page.getByLabel(/code/i), page.getByRole('textbox').first()]);
          if (!field) throw new NeedsUserError('Fiverr asked for a code but the code field was not recognised. Enter it in the browser window.', await shot(page));
          await field.fill(v.code);
          await pause(page, 800);
          await (await firstVisible(page, [page.getByRole('button', { name: /verify|continue|submit/i })]))?.click();
        }
      } else if (step === 'bad-credentials') {
        throw new NeedsUserError('Fiverr rejected the saved username or password. Update it on the Profiles page, or sign in with "Open browser to fix".', await shot(page));
      } else if (step === 'unknown-2fa') {
        throw new NeedsUserError('Fiverr asked for a second factor this agent does not handle. Complete it in the browser window.', await shot(page));
      } else {
        throw new NeedsUserError('The Fiverr sign-in page looks different than expected. Sign in with "Open browser to fix".', await shot(page));
      }
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      await pause(page);
    }
    throw new NeedsUserError('Fiverr sign-in did not finish. Sign in with "Open browser to fix".', await shot(page));
  },

  async updateGig(page, p) {
    const g = parseGigUrl(p.gigUrl);
    if (!g) throw new NeedsUserError('This task has no valid Fiverr gig link.');
    await page.goto(FIVERR.editGig(g.user, g.slug), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await requireNoChallenge(page);
    await pause(page);
    const state = gigEditorState(await page.content(), page.url());
    if (state === 'login') throw new NeedsUserError('The Fiverr session expired. Use "Connect via browser" to sign in again.', await shot(page));
    if (state === 'not-owner') throw new NeedsUserError('Fiverr did not open the editor for this gig. Check the gig link belongs to this account.', await shot(page));
    if (state !== 'editor') throw new NeedsUserError('The Fiverr gig editor looks different than expected. Nothing was changed.', await shot(page));

    if (p.title) {
      const t = await firstVisible(page, [page.getByLabel(/gig title/i), page.locator('textarea[name*="title" i]'), page.getByRole('textbox', { name: /title/i })]);
      if (!t) throw new NeedsUserError('Could not find the gig title box. Nothing was changed.', await shot(page));
      await t.fill(p.title);
      await pause(page, 1000);
    }
    if (p.tags?.length) {
      const tagBox = await firstVisible(page, [page.getByLabel(/search tags|positive keywords|tags/i), page.locator('input[name*="tag" i]')], 4000);
      if (!tagBox) throw new NeedsUserError('Could not find the gig tags box. Nothing was saved.', await shot(page));
      // Existing tags are removed via their close buttons, then the new ones typed in.
      const remove = page.getByRole('button', { name: /remove tag|delete tag/i });
      for (let n = await remove.count(); n > 0; n--) { await remove.first().click().catch(() => undefined); await pause(page, 300); }
      for (const tag of p.tags.slice(0, 5)) { await tagBox.fill(tag); await tagBox.press('Enter'); await pause(page, 500); }
    }
    if (p.title || p.tags?.length) await saveStep(page);

    if (p.price != null) {
      await page.goto(FIVERR.editGig(g.user, g.slug).replace('step=0&tab=general', 'step=1&tab=pricing'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await requireNoChallenge(page);
      await pause(page);
      const price = await firstVisible(page, [page.getByLabel(/price/i), page.locator('input[name*="price" i]')]);
      if (!price) throw new AmbiguousSubmitError('Title/tags may be saved, but the price field was not found. Check the gig on Fiverr before retrying.', await shot(page));
      await price.fill(String(p.price));
      await pause(page, 1000);
      await saveStep(page);
    }
    if (p.description) {
      await page.goto(FIVERR.editGig(g.user, g.slug).replace('step=0&tab=general', 'step=2&tab=description'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await requireNoChallenge(page);
      await pause(page);
      const d = await firstVisible(page, [page.getByLabel(/description/i), page.locator('[contenteditable="true"]'), page.locator('textarea').first()]);
      if (!d) throw new AmbiguousSubmitError('Earlier steps may be saved, but the description box was not found. Check the gig on Fiverr before retrying.', await shot(page));
      await d.fill(p.description);
      await pause(page, 1000);
      await saveStep(page);
    }
    return { url: `https://www.fiverr.com/${g.user}/${g.slug}` };
  },

  async updateProfile(page, p) {
    const user = parseFiverrProfileUrl(p.profileUrl);
    if (!user) throw new NeedsUserError('This task has no valid Fiverr profile link.');
    await page.goto(FIVERR.profile(user), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await requireNoChallenge(page);
    await pause(page);
    const state = sellerProfileState(await page.content(), page.url());
    if (state === 'login') throw new NeedsUserError('The Fiverr session expired. Use "Connect via browser" to sign in again.', await shot(page));
    if (state === 'not-owner') throw new NeedsUserError('Fiverr opened a profile this account cannot edit. Check the profile link. Nothing was changed.', await shot(page));
    if (state !== 'editor') throw new NeedsUserError('The Fiverr profile page looks different than expected. Nothing was changed.', await shot(page));

    let saved = 0;
    const fail = async (msg: string) => new (saved ? AmbiguousSubmitError : NeedsUserError)(`${msg}${saved ? ' The description may already be saved: check your Fiverr profile before retrying.' : ' Nothing was changed.'}`, await shot(page));
    if (p.description) {
      const edit = await firstVisible(page, [page.getByRole('button', { name: /edit description/i }), page.getByRole('link', { name: /edit description/i })], 6000);
      if (!edit) throw await fail('Could not find "Edit description".');
      await edit.click();
      await pause(page, 1500);
      const box = await firstVisible(page, [page.getByLabel(/description/i), page.locator('textarea').first()], 4000);
      if (!box) throw await fail('The description editor looks different than expected.');
      await box.fill(p.description);
      await pause(page, 1000);
      await saveProfileStep(page, 'description', saved);
      saved++;
    }
    if (p.skills?.length) {
      const edit = await firstVisible(page, [page.getByRole('button', { name: /edit skills|add (new )?skill/i }), page.getByRole('link', { name: /edit skills|add (new )?skill/i })], 6000);
      if (!edit) throw await fail('Could not find the skills editor.');
      await edit.click();
      await pause(page, 1500);
      const box = await firstVisible(page, [page.getByRole('combobox'), page.getByLabel(/skill/i)], 4000);
      if (!box) throw await fail('The skills editor looks different than expected.');
      for (const skill of p.skills.slice(0, 10)) {
        await box.fill(skill);
        await pause(page, 1200);
        const opt = page.getByRole('option', { name: new RegExp(`^${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).first();
        if (!(await opt.isVisible().catch(() => false))) throw await fail(`Fiverr has no skill named exactly "${skill}". Edit the skills and approve again.`);
        await opt.click();
        await pause(page, 500);
      }
      await saveProfileStep(page, 'skills', saved);
      saved++;
    }
    return { url: FIVERR.profile(user) };
  },
};

async function saveStep(page: Page) {
  const btn = await firstVisible(page, [page.getByRole('button', { name: /^save( & continue)?$|save changes|update gig/i })], 6000);
  if (!btn) throw new AmbiguousSubmitError('Could not find Fiverr\'s Save button; some edits may not be saved. Check the gig on Fiverr before retrying.', await shot(page));
  try {
    await btn.click();
    await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => undefined);
    await pause(page);
  } catch {
    throw new AmbiguousSubmitError('Saving the gig did not finish cleanly. Check the gig on Fiverr before retrying.', await shot(page));
  }
  const c = await pageChallenge(page);
  if (c) throw new AmbiguousSubmitError(`${c.message} Some edits may already be saved; check the gig first.`, await shot(page));
  const text = await page.locator('body').innerText().catch(() => '');
  if (/please (fix|correct)|is required|too (long|short)|not allowed/i.test(text) && !gigSaved(await page.content())) {
    throw new NeedsUserError('Fiverr refused the edit (a field failed its rules). Adjust the draft and approve again.', await shot(page));
  }
}

async function saveProfileStep(page: Page, what: string, savedBefore: number) {
  const btn = await firstVisible(page, [page.getByRole('button', { name: /^(save|update|add)( changes)?$/i })], 6000);
  if (!btn) throw new (savedBefore ? AmbiguousSubmitError : NeedsUserError)(`Could not find Fiverr's Save button for the ${what}.${savedBefore ? ' Earlier changes may be saved: check your profile.' : ' Nothing was changed.'}`, await shot(page));
  await requireNoChallenge(page);
  try {
    await btn.click();
    await btn.waitFor({ state: 'hidden', timeout: 20_000 });
    await pause(page);
  } catch {
    throw new AmbiguousSubmitError(`Fiverr did not confirm the ${what} change. Check your Fiverr profile before retrying.`, await shot(page));
  }
}
