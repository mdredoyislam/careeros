// Shared by the Upwork and Fiverr site modules. Pure detection runs on saved HTML in tests and on page.content() live.
// There is deliberately no evasion here: a challenge is reported to the user, never worked around.
import type { Page } from 'playwright-core';
import { find, findAll, parseHtml, textOf, titleOf, type El } from './html';

export type Site = 'UPWORK' | 'FIVERR';

/** The browser stopped for a human: CAPTCHA, bot check, unknown 2FA, unrecognised layout, rejected password. */
export class NeedsUserError extends Error {
  constructor(message: string, public screenshot: Buffer | null = null) {
    super(message);
  }
}

/** Something broke after the submit click: the site may or may not have accepted it. Never retried automatically. */
export class AmbiguousSubmitError extends NeedsUserError {}

export interface Challenge { kind: 'cloudflare' | 'perimeterx' | 'captcha' | 'human-check'; message: string }

const CHALLENGE_TITLES: [RegExp, Challenge['kind']][] = [
  [/^just a moment/i, 'cloudflare'],
  [/attention required.*cloudflare/i, 'cloudflare'],
  [/needs a human touch/i, 'perimeterx'],
  [/access to this page has been denied/i, 'perimeterx'],
];
const CHALLENGE_TEXT: [RegExp, Challenge['kind']][] = [
  [/verify (that )?you are (a )?human/i, 'human-check'],
  [/press (&|and) hold/i, 'perimeterx'],
  [/are you a robot|i'?m not a robot/i, 'captcha'],
  [/checking (if the site connection is secure|your browser)/i, 'cloudflare'],
];

/** CAPTCHA / bot-check detection. Any hit stops automation and hands the window to the user. */
export function detectChallengeHtml(html: string, url = ''): Challenge | null {
  if (/\/cdn-cgi\/challenge-platform|challenges\.cloudflare\.com/i.test(url)) return challenge('cloudflare');
  const root = parseHtml(html);
  const title = titleOf(root);
  for (const [re, kind] of CHALLENGE_TITLES) if (re.test(title)) return challenge(kind);
  const marker = find(root, (e) =>
    /cf-turnstile|cf-chl|challenge-platform|up-challenge-container|px-captcha|g-recaptcha|h-captcha|arkose|funcaptcha/i.test(`${e.attrs.id ?? ''} ${e.attrs.class ?? ''} ${e.attrs.name ?? ''}`)
    || (e.tag === 'iframe' && /recaptcha|hcaptcha|turnstile|arkoselabs|funcaptcha|captcha/i.test(e.attrs.src ?? '')));
  if (marker) {
    const sig = `${marker.attrs.id ?? ''} ${marker.attrs.class ?? ''} ${marker.attrs.name ?? ''} ${marker.attrs.src ?? ''}`;
    return challenge(/px-/.test(sig) ? 'perimeterx' : /cf-|challenge|turnstile/.test(sig) ? 'cloudflare' : 'captcha');
  }
  const text = textOf(find(root, (e) => e.tag === 'body')).slice(0, 5000);
  for (const [re, kind] of CHALLENGE_TEXT) if (re.test(text)) return challenge(kind);
  return null;
}

function challenge(kind: Challenge['kind']): Challenge {
  const what = kind === 'cloudflare' ? 'a Cloudflare security check' : kind === 'perimeterx' ? 'a "human check"' : kind === 'captcha' ? 'a CAPTCHA' : 'a "verify you are human" check';
  return { kind, message: `The site is showing ${what}. Use "Open browser to fix", complete it yourself, then retry.` };
}

/** Visible form controls in saved HTML (used by parsers to classify login steps). */
export function inputs(root: El) {
  return findAll(root, (e) => e.tag === 'input' || e.tag === 'textarea').filter((e) => e.attrs.type !== 'hidden');
}

export type LoginStep = 'logged-in' | 'username' | 'password' | 'email-code' | 'unknown-2fa' | 'bad-credentials' | 'unknown';

/** Classifies a login-flow page from its HTML. Site modules add the URL rules. */
export function loginStepHtml(html: string): Exclude<LoginStep, 'logged-in'> {
  const root = parseHtml(html);
  const text = textOf(find(root, (e) => e.tag === 'body'));
  if (/(incorrect|wrong|invalid) (username|email|password)|password is incorrect|couldn'?t find (an|your) account|username or password/i.test(text)) return 'bad-credentials';
  const fields = inputs(root);
  const attr = (e: El) => `${e.attrs.id ?? ''} ${e.attrs.name ?? ''} ${e.attrs.autocomplete ?? ''} ${e.attrs['aria-label'] ?? ''} ${e.attrs.placeholder ?? ''}`;
  if (/authenticator app|security question|security key|passkey|text message|sms code/i.test(text)) return 'unknown-2fa';
  if (fields.some((e) => /one-time-code|otp|verification.?code|\bcode\b|deviceAuthOtp/i.test(attr(e))) || /(enter|we sent|sent you) (the |a )?(\d-digit |verification )?code/i.test(text)) return 'email-code';
  if (fields.some((e) => e.attrs.type === 'password' || /password/i.test(attr(e)))) return 'password';
  if (fields.some((e) => /username|email|identification|login/i.test(attr(e)))) return 'username';
  return 'unknown';
}

/** Fixed, human-ish pause between steps: no randomisation, just not hammering the site. */
export const stepDelayMs = () => Math.max(0, Number(process.env.MARKET_STEP_DELAY_MS ?? 2500));
export const pause = (page: Page, ms = stepDelayMs()) => page.waitForTimeout(ms);

/** Only same-site https URLs are ever opened (verification links, job URLs, gig URLs). */
export function onSite(raw: string, domain: 'upwork.com' | 'fiverr.com'): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase();
    return h === domain || h.endsWith(`.${domain}`) ? u : null;
  } catch {
    return null;
  }
}

export async function pageChallenge(page: Page): Promise<Challenge | null> {
  return detectChallengeHtml(await page.content().catch(() => ''), page.url());
}

export async function shot(page: Page): Promise<Buffer | null> {
  return page.screenshot({ fullPage: false, timeout: 10_000 }).catch(() => null);
}

/** First locator (in order) that is visible within the timeout, or null. Lets each step list role/text fallbacks. */
export async function firstVisible(page: Page, candidates: ReturnType<Page['locator']>[], timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const c of candidates) if (await c.first().isVisible().catch(() => false)) return c.first();
    await page.waitForTimeout(250);
  }
  return null;
}

export interface Credentials { username: string; password: string }
export type Verification = { code: string } | { link: string } | null;
export interface LoginHelpers {
  credentials: () => Credentials | null;
  /** Reads the site's email for a code or link sent after `since`. Null if none arrived in time or Gmail isn't connected. */
  waitForCode: (since: Date) => Promise<Verification>;
}

export interface UpworkJob { externalId: string; url: string; title: string; budget: string | null; snippet: string; posted: string | null }
export interface ProposalPayload { jobUrl: string; coverLetter: string; rate?: number | null; answers?: string[] | null }
export interface GigPayload { gigUrl: string; title?: string | null; description?: string | null; tags?: string[] | null; price?: number | null }
/** Only the fields set are changed on the site; the rest stay as they are. */
export interface UpworkProfilePayload { profileUrl?: string | null; title?: string | null; overview?: string | null; skills?: string[] | null; hourlyRate?: number | null }
export interface FiverrProfilePayload { profileUrl: string; description?: string | null; skills?: string[] | null }
export interface SubmitResult { url: string | null; alreadySubmitted?: boolean; note?: string }

/** What a site module implements. Every function takes a Playwright Page from the driver; none launches a browser. */
export interface SiteModule {
  site: Site;
  domain: 'upwork.com' | 'fiverr.com';
  homeUrl: string;
  loginUrl: string;
  /** Pure, non-navigating check on the current page (used while the user signs in by hand). */
  looksLoggedIn(html: string, url: string): boolean;
  /** May navigate to a signed-in-only page to find out. */
  isLoggedIn(page: Page): Promise<boolean>;
  login(page: Page, h: LoginHelpers): Promise<void>;
  detectChallenge(page: Page): Promise<Challenge | null>;
}
