// Shared by the ATS site modules. Scanning is pure (parse5 over page HTML) so it runs on saved fixtures in tests and on
// page.content() live. There is deliberately no evasion here: a CAPTCHA or bot check stops the run and goes to the user.
import { closest, find, findAll, parseHtml, textOf, titleOf, type El } from '../../marketplace/sites/html';

export type AtsSite = 'GREENHOUSE' | 'LEVER' | 'ASHBY' | 'WORKABLE';

export type FieldKind = 'text' | 'textarea' | 'select' | 'combobox' | 'radio' | 'checkbox' | 'yesno' | 'file';

/** One question on an application form, as the scanner saw it. `selector` is a CSS selector for the control (or its group). */
export interface FormField {
  label: string;
  required: boolean;
  kind: FieldKind;
  selector: string;
  /** input type for text fields (email, tel…), accept list for files. */
  inputType?: string;
  /** `selector` (radio/checkbox groups) targets that one option. */
  options: { label: string; value: string; selector?: string }[];
}

export interface AtsSiteModule {
  site: AtsSite;
  label: string;
  /** Returns the public application-form URL for a job URL on this ATS, or null if the URL is not one of its job pages. */
  applyUrl(u: URL): string | null;
  /** Waited for after navigation: the form is on screen. */
  formSelector: string;
  /** Accessible name of the final submit button. */
  submitName: RegExp;
  scan(html: string): FormField[];
  /** After Submit: did the site confirm the application? Returns the confirmation text, or null. */
  confirmation(html: string, url: string): string | null;
}

export { parseHtml, find, findAll, textOf, closest, type El };

/** CSS attribute-safe quoting for ids and names taken from page HTML. */
export const q = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
export const byId = (id: string) => `[id=${q(id)}]`;
export const byName = (name: string) => `[name=${q(name)}]`;

/** Label text without the required-marker glyphs sites append. */
export const cleanLabel = (s: string) => s.replace(/[*✱]/g, '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
export const hasRequiredMark = (s: string) => /[*✱]/.test(s);

export const isHiddenInput = (e: El) => e.tag === 'input' && (e.attrs.type ?? '').toLowerCase() === 'hidden';

export function optionsOf(select: El) {
  return findAll(select, (e) => e.tag === 'option')
    .map((o) => ({ label: textOf(o), value: o.attrs.value ?? textOf(o) }))
    .filter((o) => o.label && o.value !== '');
}

/** Visible confirmation text, matched case-insensitively against the phrases these ATS show after a submit. */
export function confirmationText(html: string, phrases: RegExp): string | null {
  const root = parseHtml(html);
  const text = textOf(find(root, (e) => e.tag === 'body') ?? root).slice(0, 20_000);
  const m = phrases.exec(text);
  if (!m) return null;
  const start = Math.max(0, m.index - 40);
  return text.slice(start, m.index + 240).trim();
}

export interface Challenge { kind: 'cloudflare' | 'captcha' | 'human-check'; message: string }

const INTERSTITIAL_TITLES = [/^just a moment/i, /attention required/i, /access denied/i, /are you a (human|robot)/i];
const INTERSTITIAL_TEXT = [/verify (that )?you are (a )?human/i, /checking (if the site connection is secure|your browser)/i, /press (&|and) hold/i, /i'?m not a robot/i];

/** An iframe that is a visible CAPTCHA (not the invisible/passive widgets these forms always load). */
function visibleCaptchaFrame(e: El) {
  if (e.tag !== 'iframe') return false;
  const sig = `${e.attrs.src ?? ''} ${e.attrs.title ?? ''}`;
  if (!/hcaptcha|recaptcha|turnstile|challenges\.cloudflare\.com|arkoselabs|funcaptcha/i.test(sig)) return false;
  const hidden = (el: El | null): boolean => {
    for (let p = el; p; p = p.parent) {
      const style = (p.attrs.style ?? '').replace(/\s+/g, '').toLowerCase();
      if (p.attrs.hidden !== undefined || /visibility:hidden|display:none|opacity:0(;|$)|top:-\d{4,}px/.test(style)) return true;
    }
    return false;
  };
  return !hidden(e);
}

/**
 * CAPTCHA / bot-check detection on page HTML. Lever, Ashby and Workable always embed an invisible hCaptcha,
 * reCAPTCHA or Turnstile; only a challenge the user would actually see counts.
 */
export function detectChallengeHtml(html: string, url = ''): Challenge | null {
  if (/\/cdn-cgi\/challenge-platform|challenges\.cloudflare\.com/i.test(url)) return challenge('cloudflare');
  const root = parseHtml(html);
  const title = titleOf(root);
  if (INTERSTITIAL_TITLES.some((re) => re.test(title))) return challenge('cloudflare');
  if (find(root, visibleCaptchaFrame)) return challenge('captcha');
  const body = textOf(find(root, (e) => e.tag === 'body')).slice(0, 5000);
  if (INTERSTITIAL_TEXT.some((re) => re.test(body))) return challenge('human-check');
  return null;
}

export function challenge(kind: Challenge['kind']): Challenge {
  const what = kind === 'cloudflare' ? 'a security check' : kind === 'captcha' ? 'a CAPTCHA' : 'a "verify you are human" check';
  return { kind, message: `The job site is showing ${what}. The agent does not solve these. Open the job and apply by hand.` };
}

/** Live selectors for the same: visible challenge frames only (isVisible ignores visibility:hidden widgets). */
export const CHALLENGE_FRAME_SELECTORS = [
  'iframe[src*="hcaptcha.com"][src*="frame=challenge"]',
  'iframe[title*="hCaptcha challenge" i]:not([title*="checkbox" i])',
  'iframe[title*="checkbox for hCaptcha" i]',
  'iframe[title="reCAPTCHA"]',
  'iframe[title*="recaptcha challenge" i]',
  'iframe[src*="challenges.cloudflare.com"]',
  'iframe[src*="arkoselabs"]',
];

/** https URL on exactly `host` (or one of `hosts`), or null. Job URLs come from job boards and are untrusted. */
export function onHost(u: URL, hosts: string[]): boolean {
  return u.protocol === 'https:' && hosts.includes(u.hostname.toLowerCase()) && !u.username && !u.password && (!u.port || u.port === '443');
}

export const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
