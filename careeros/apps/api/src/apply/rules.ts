// Pure auto-apply rules: which job sites are supported, how CV facts map to form questions, and who may queue what.
// No I/O, so all of it is unit-tested; the service and the browser submitter only enforce what these return.
import { can, type Role } from '@careeros/shared';
import type { CvContent } from '../jobs/match';
import { ashby } from './sites/ashby';
import type { AtsSiteModule, FormField } from './sites/common';
import { greenhouse } from './sites/greenhouse';
import { lever } from './sites/lever';
import { workable } from './sites/workable';

export const APPLY_QUEUE = 'apply';
export const SUBMIT_STATES = ['QUEUED', 'RUNNING', 'NEEDS_USER', 'DONE', 'FAILED'] as const;
export type SubmitState = (typeof SUBMIT_STATES)[number];

export interface ApplyJob { applicationId: string; workspaceId: string; actorId: string }

export const SITES: AtsSiteModule[] = [greenhouse, lever, ashby, workable];
export const SUPPORTED_SITE_LABELS = SITES.map((s) => s.label);

/** The supported ATS for a job URL and its public application-form URL, or null ("apply by hand"). */
export function siteFor(raw: string | null | undefined): { site: AtsSiteModule; applyUrl: string } | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  for (const site of SITES) {
    const applyUrl = site.applyUrl(u);
    if (applyUrl) return { site, applyUrl };
  }
  return null;
}

// ---- who may do what ----

export type Check = { ok: true } | { ok: false; status: 400 | 403 | 409; message: string };

/** Queue (or retry) an auto-apply. Approvers only, approved applications only, never twice. */
export function checkEnqueue(app: { status: string; submitState: string | null }, role: Role): Check {
  if (!can(role, 'content.approve')) return { ok: false, status: 403, message: 'Only owners and admins can let the agent apply' };
  if (app.status !== 'APPROVED') return { ok: false, status: 400, message: 'Approve the application before the agent can apply' };
  if (app.submitState === 'DONE') return { ok: false, status: 409, message: 'The agent already applied to this job' };
  if (app.submitState === 'RUNNING') return { ok: false, status: 409, message: 'The agent is applying right now' };
  if (app.submitState === 'QUEUED') return { ok: false, status: 409, message: 'This application is already queued' };
  return { ok: true };
}

export function checkCancel(app: { submitState: string | null }, role: Role): Check {
  if (!can(role, 'content.approve')) return { ok: false, status: 403, message: 'Only owners and admins can change auto-apply' };
  if (app.submitState !== 'QUEUED') return { ok: false, status: 409, message: 'Only a queued auto-apply can be cancelled' };
  return { ok: true };
}

/** States from which an enqueue may overwrite submitState (the conditional update in the service). */
export const ENQUEUE_FROM: (SubmitState | null)[] = [null, 'NEEDS_USER', 'FAILED'];

// ---- CV facts -> form answers ----

export interface Profile {
  firstName: string; lastName: string; fullName: string; email: string; phone: string; location: string;
  headline: string; summary: string; currentCompany: string;
  linkedin: string; github: string; website: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const withScheme = (l: string) => (!l ? '' : /^https?:\/\//i.test(l) ? l : `https://${l}`);

/** Only facts present in the CV. Missing ones stay '' and become questions for the user if a form requires them. */
export function profileFrom(cv: CvContent): Profile {
  const b = cv.basics ?? {};
  const fullName = str(b.name).replace(/\s+/g, ' ');
  const parts = fullName.split(' ').filter(Boolean);
  const links = (Array.isArray(b.links) ? b.links : []).map(str).filter(Boolean);
  const find = (re: RegExp) => withScheme(links.find((l) => re.test(l)) ?? '');
  const current = (cv.experience ?? []).find((e) => /present|current|now/i.test(str(e.end))) ?? null;
  return {
    fullName, firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] ?? '', lastName: parts.length > 1 ? parts[parts.length - 1] : '',
    email: str(b.email), phone: str(b.phone), location: str(b.location), headline: str(b.headline), summary: str(cv.summary),
    currentCompany: str(current?.company),
    linkedin: find(/linkedin\.com/i), github: find(/github\.com/i),
    website: withScheme(links.find((l) => !/linkedin\.com|github\.com/i.test(l)) ?? ''),
  };
}

export type Fill =
  | { kind: 'text'; selector: string; value: string; label: string }
  | { kind: 'combobox'; selector: string; value: string; label: string }
  | { kind: 'file'; selector: string; file: 'resume' | 'cover'; label: string }
  /** Pick one option: `selector` is the group (a <select>) or, for radios, the option itself. */
  | { kind: 'option'; selector: string; field: FormField['kind']; value: string; optionLabel: string; label: string }
  | { kind: 'check'; selector: string; label: string };

export interface Plan { fills: Fill[]; unanswered: string[] }

const EEO = /\b(gender|sex|pronouns?|race|racial|ethnic(ity)?|hispanic|latin[oax]|veteran|disabilit(y|ies)|sexual orientation|transgender|lgbt)/i;
const DECLINE = /decline|prefer not|choose not|don'?t wish|do not wish|not to (say|disclose|answer|self-identify)|rather not/i;
/** Consent we may tick only when the form requires it: acknowledging the privacy notice or that the CV facts are accurate. */
const REQUIRED_ACK = /privacy (policy|notice)|terms|acknowledge|i (have )?read|i agree|i consent|accurate|true and complete|data (processing|protection)/i;
const MARKETING = /marketing|newsletter|future (job )?opportunit|talent (pool|community)|sms|whats ?app|text messag/i;

const MORE_ASKED = /relocat|willing to|open to|sponsor|authori[sz]|visa|salary|notice period/i;

type Rule = { re: RegExp; kinds: FormField['kind'][]; value: (p: Profile, cover: string) => string; what: string };
// Order matters: the first matching rule wins ("first name" before "name").
const RULES: Rule[] = [
  { re: /^(preferred |legal )?first name|^given name|^forename/i, kinds: ['text'], value: (p) => p.firstName, what: 'first name' },
  { re: /^(legal )?last name|^surname|^family name/i, kinds: ['text'], value: (p) => p.lastName, what: 'last name' },
  { re: /^(full |legal |your )?name$/i, kinds: ['text'], value: (p) => p.fullName, what: 'name' },
  { re: /e-?mail/i, kinds: ['text'], value: (p) => p.email, what: 'email' },
  { re: /phone|mobile|telephone/i, kinds: ['text'], value: (p) => p.phone, what: 'phone' },
  { re: /linkedin/i, kinds: ['text', 'textarea'], value: (p) => p.linkedin, what: 'LinkedIn URL' },
  { re: /github/i, kinds: ['text', 'textarea'], value: (p) => p.github, what: 'GitHub URL' },
  { re: /portfolio|personal (web)?site|^website|other website/i, kinds: ['text', 'textarea'], value: (p) => p.website, what: 'website' },
  { re: /^(current )?(location|city)$|^address$|where (are you|do you) (currently )?(located|live|based)|current location|where do you plan on working from/i, kinds: ['text', 'combobox'], value: (p) => p.location, what: 'location' },
  { re: /^(current )?(company|employer)$|current (company|employer)/i, kinds: ['text'], value: (p) => p.currentCompany, what: 'current company' },
  { re: /^headline$/i, kinds: ['text'], value: (p) => p.headline, what: 'headline' },
  { re: /^summary$/i, kinds: ['textarea'], value: (p) => p.summary, what: 'summary' },
  { re: /cover letter|additional information|anything else|message to the hiring/i, kinds: ['textarea', 'text'], value: (_p, c) => c, what: 'cover letter' },
];

/**
 * Decides every answer before anything is typed. A required question the CV can't answer factually goes to
 * `unanswered`, and the caller stops: the agent never guesses, picks "Yes", or invents a salary.
 */
export function planFields(fields: FormField[], p: Profile, coverLetter: string): Plan {
  const fills: Fill[] = [];
  const unanswered: string[] = [];
  const ask = (f: FormField, why?: string) => { if (f.required) unanswered.push(why ? `${f.label} (${why})` : f.label); };

  for (const f of fields) {
    const label = f.label || 'Untitled question';
    if (f.kind === 'file') {
      if (/resume|cv\b|curriculum/i.test(label)) fills.push({ kind: 'file', selector: f.selector, file: 'resume', label });
      else if (/cover letter/i.test(label)) fills.push({ kind: 'file', selector: f.selector, file: 'cover', label });
      else ask(f);
      continue;
    }
    if (EEO.test(label)) {
      // Voluntary self-identification: "decline" when offered, otherwise left blank; a required one without it is the user's call.
      const decline = f.options.find((o) => DECLINE.test(o.label));
      if (decline && (f.kind === 'radio' || f.kind === 'select')) {
        fills.push({ kind: 'option', selector: f.kind === 'radio' ? decline.selector ?? f.selector : f.selector, field: f.kind, value: decline.value, optionLabel: decline.label, label });
      }
      else ask(f, 'voluntary self-identification');
      continue;
    }
    if (f.kind === 'checkbox' && f.options.length <= 1) {
      const text = `${label} ${f.options[0]?.label ?? ''}`;
      if (f.required && REQUIRED_ACK.test(text) && !MARKETING.test(text)) fills.push({ kind: 'check', selector: f.selector, label });
      else ask(f);
      continue;
    }
    // A second question in the same label (e.g. "…location? Are you willing to relocate?") is not ours to answer.
    const rule = MORE_ASKED.test(label) ? undefined : RULES.find((r) => r.re.test(label) && r.kinds.includes(f.kind));
    if (!rule) { ask(f); continue; }
    const value = rule.value(p, coverLetter);
    if (!value) { ask(f, `no ${rule.what} in your CV`); continue; }
    fills.push({ kind: f.kind === 'combobox' ? 'combobox' : 'text', selector: f.selector, value, label });
  }
  return { fills, unanswered };
}

/** User-facing text for an unanswerable form. */
export function unansweredMessage(questions: string[], url: string): string {
  const list = questions.slice(0, 8).map((x) => `• ${x.slice(0, 160)}`).join('\n');
  const more = questions.length > 8 ? `\n…and ${questions.length - 8} more` : '';
  return `The form asks ${questions.length === 1 ? 'a question' : 'questions'} your CV doesn't answer, so the agent stopped before filling anything:\n${list}${more}\nApply by hand: ${url}`;
}

export const byHandMessage = (url: string | null) => url
  ? `The agent only applies on ${SUPPORTED_SITE_LABELS.join(', ')} application forms. Apply by hand: ${url}`
  : 'This job has no link, so the agent cannot apply. Apply by hand on the company site.';

/** Safe resume file name from the candidate's name. */
export const resumeFileName = (name: string) => `${(name.replace(/[^\p{L}\p{N} .-]/gu, '').trim() || 'Resume').slice(0, 60)} - Resume.pdf`;
