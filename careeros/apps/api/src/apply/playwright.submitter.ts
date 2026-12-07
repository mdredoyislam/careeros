// Real ApplySubmitter: plain playwright-core driving the installed Google Chrome. No stealth, no fingerprint changes,
// no CAPTCHA solving: the job site sees an automated Chrome, and any challenge hands the application back to the user.
// Each run uses a throwaway profile and temp files under os.tmpdir(), removed whatever happens.
import { Injectable, Logger } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { coverHtml, resumeHtml } from './resume';
import { byHandMessage, planFields, profileFrom, resumeFileName, siteFor, unansweredMessage, type Fill } from './rules';
import { challenge, CHALLENGE_FRAME_SELECTORS, detectChallengeHtml, type AtsSiteModule } from './sites/common';
import type { ApplySubmitter, SubmitInput, SubmitOutcome } from './submitter';

const RUN_TIMEOUT_MS = 5 * 60_000;
const CONFIRM_TIMEOUT_MS = 30_000;

/** Visible by default so the person can watch; APPLY_HEADLESS=true hides the window. */
export const applyHeadless = () => process.env.APPLY_HEADLESS === 'true';

/**
 * Local testing only: APPLY_SANDBOX_URL=http://localhost:<port> sends the browser to a local copy of the ATS forms
 * (`<sandbox>/<site>/<host><path>`) and blocks every other request, so a test run can never reach a real employer.
 * Ignored in production and for anything but localhost.
 */
export function sandboxOrigin(): string | null {
  const raw = process.env.APPLY_SANDBOX_URL;
  if (!raw || process.env.NODE_ENV === 'production') return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) ? u.origin : null;
  } catch {
    return null;
  }
}
export const sandboxUrl = (origin: string, site: AtsSiteModule, url: string) => {
  const u = new URL(url);
  return `${origin}/${site.site.toLowerCase()}/${u.hostname}${u.pathname}${u.search}`;
};

class Stop extends Error {
  constructor(public outcome: SubmitOutcome) { super(outcome.message); }
}
const needsUser = (message: string) => new Stop({ status: 'NEEDS_USER', message });

@Injectable()
export class PlaywrightSubmitter implements ApplySubmitter {
  private log = new Logger('ApplyBrowser');

  async submit(input: SubmitInput): Promise<SubmitOutcome> {
    const target = siteFor(input.jobUrl);
    if (!target) return { status: 'NEEDS_USER', message: byHandMessage(input.jobUrl) };
    // Belt and braces: test runs bind a fake, and must never reach a real job site even if one forgets to.
    if (process.env.NODE_ENV === 'test' && process.env.APPLY_ALLOW_BROWSER !== 'true') {
      return { status: 'NEEDS_USER', message: `The browser is disabled in tests. Apply by hand: ${target.applyUrl}` };
    }
    const profile = profileFrom(input.cv);
    if (!profile.email || !profile.fullName) return { status: 'NEEDS_USER', message: `Add your name and email to the CV first. Apply by hand: ${target.applyUrl}` };

    const { chromium } = await import('playwright-core');
    const dir = await mkdtemp(join(tmpdir(), 'careeros-apply-'));
    let ctx: BrowserContext | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      ctx = await chromium.launchPersistentContext(join(dir, 'profile'), { channel: 'chrome', headless: applyHeadless(), viewport: null, acceptDownloads: false });
      const sandbox = sandboxOrigin();
      if (sandbox) await ctx.route('**/*', (r) => (r.request().url().startsWith(`${sandbox}/`) || r.request().url().startsWith('data:') ? r.continue() : r.abort()));
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      page.setDefaultTimeout(20_000);
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The browser run took too long and was stopped')), RUN_TIMEOUT_MS); });
      return await Promise.race([this.run(ctx, page, dir, target.site, target.applyUrl, input, profile), timeout]);
    } catch (e) {
      if (e instanceof Stop) return e.outcome;
      const message = ((e as Error).message || 'Unknown error').split('\n')[0].slice(0, 300);
      this.log.warn(`apply ${input.applicationId} failed: ${message}`);
      return { status: 'FAILED', message: `The browser stopped before submitting: ${message}. Nothing was sent. Retry or apply by hand: ${target.applyUrl}` };
    } finally {
      clearTimeout(timer);
      await ctx?.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch((e: Error) => this.log.warn(`could not remove a temp profile: ${e.message}`));
    }
  }

  private async challenge(page: Page) {
    const html = await page.content().catch(() => '');
    const c = detectChallengeHtml(html, page.url());
    if (c) return c.message;
    for (const sel of CHALLENGE_FRAME_SELECTORS) {
      if (await page.locator(sel).first().isVisible().catch(() => false)) return challenge('captcha').message;
    }
    return null;
  }

  private async run(ctx: BrowserContext, page: Page, dir: string, site: AtsSiteModule, url: string, input: SubmitInput, profile: ReturnType<typeof profileFrom>): Promise<SubmitOutcome> {
    const sandbox = sandboxOrigin();
    await page.goto(sandbox ? sandboxUrl(sandbox, site, url) : url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    // Redirects must stay on the same ATS (Workable short links resolve to the account's page).
    if (sandbox ? !page.url().startsWith(`${sandbox}/`) : !site.applyUrl(new URL(page.url())) && !siteFor(page.url())) throw needsUser(`The job page moved somewhere the agent doesn't handle (${new URL(page.url()).hostname}). Apply by hand: ${url}`);
    const c0 = await this.challenge(page);
    if (c0) throw needsUser(`${c0} ${url}`);
    const form = await page.locator(site.formSelector).first().waitFor({ state: 'attached', timeout: 25_000 }).then(() => true, () => false);
    if (!form) {
      const c = await this.challenge(page);
      throw needsUser(c ? `${c} ${url}` : `The application form didn't load (the job may be closed). Apply by hand: ${url}`);
    }
    await page.waitForTimeout(1500); // let client-rendered questions settle

    const fields = site.scan(await page.content());
    if (!fields.length) throw needsUser(`The agent didn't recognise this ${site.label} form. Apply by hand: ${url}`);
    const plan = planFields(fields, profile, input.coverLetter);
    // Decide everything first: a question the CV can't answer means we stop before typing a single field.
    if (plan.unanswered.length) throw needsUser(unansweredMessage(plan.unanswered, url));

    const files = await this.renderFiles(ctx, dir, input, profile.fullName, plan.fills);
    for (const f of plan.fills) {
      try {
        await this.fill(page, f, files);
      } catch (e) {
        throw needsUser(`Couldn't fill "${f.label.slice(0, 80)}" (${((e as Error).message || '').split('\n')[0].slice(0, 120)}). Nothing was sent. Apply by hand: ${url}`);
      }
    }
    const c1 = await this.challenge(page);
    if (c1) throw needsUser(`${c1} Nothing was sent. ${url}`);

    const button = page.getByRole('button', { name: site.submitName }).last();
    if (!(await button.isVisible().catch(() => false))) throw needsUser(`Couldn't find the Submit button. Nothing was sent. Apply by hand: ${url}`);
    const before = page.url();
    try {
      await button.click({ timeout: 10_000 });
    } catch (e) {
      throw needsUser(`The Submit click failed (${((e as Error).message || '').split('\n')[0].slice(0, 120)}). It may or may not have been sent: check your email before applying by hand at ${url}`);
    }
    // From here on, anything unclear is ambiguous: report it, never click again.
    const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1000);
      const html = await page.content().catch(() => '');
      const proof = site.confirmation(html, page.url());
      if (proof) return { status: 'DONE', message: `Applied on ${site.label}`, proof: `${proof.slice(0, 600)}\n${page.url()}` };
      const c = await this.challenge(page);
      if (c) throw needsUser(`After Submit, the site showed a CAPTCHA or bot check, so the application was probably not sent. ${c} ${url}`);
      if (page.url() === before && Date.now() > deadline - CONFIRM_TIMEOUT_MS + 5000) {
        const invalid = await page.locator('[aria-invalid="true"]').count().catch(() => 0);
        if (invalid) throw needsUser(`The form rejected ${invalid} answer${invalid === 1 ? '' : 's'} after Submit, so it was not sent. Apply by hand: ${url}`);
      }
    }
    throw needsUser(`Submitted, but ${site.label} showed no confirmation. It may or may not have gone through: check your email before applying again at ${url}`);
  }

  /** The resume PDF alone, for email applications. A headless Chrome that loads nothing but the escaped CV HTML. */
  async resumePdf(cv: SubmitInput['cv']): Promise<Buffer> {
    if (process.env.NODE_ENV === 'test' && process.env.APPLY_ALLOW_BROWSER !== 'true') return Buffer.from('%PDF-1.4 test\n');
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage();
      await page.route('**/*', (r) => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
      await page.setContent(resumeHtml(cv), { waitUntil: 'load' });
      return await page.pdf({ format: 'A4', printBackground: true });
    } finally {
      await browser.close().catch(() => undefined);
    }
  }

  /** Resume (always) and cover letter (only when a form wants it as a file) printed to PDF from the CV version. */
  private async renderFiles(ctx: BrowserContext, dir: string, input: SubmitInput, name: string, fills: Fill[]) {
    const out: { resume?: string; cover?: string } = {};
    const wanted = new Set(fills.filter((f): f is Extract<Fill, { kind: 'file' }> => f.kind === 'file').map((f) => f.file));
    if (!wanted.size) return out;
    const pdfPage = await ctx.newPage();
    try {
      // The resume is built from escaped CV text; nothing in it loads remote content.
      await pdfPage.route('**/*', (r) => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
      if (wanted.has('resume')) {
        await pdfPage.setContent(resumeHtml(input.cv), { waitUntil: 'load' });
        out.resume = join(dir, resumeFileName(name));
        await writeFile(out.resume, await pdfPage.pdf({ format: 'A4', printBackground: true }));
      }
      if (wanted.has('cover')) {
        await pdfPage.setContent(coverHtml(input.coverLetter, name), { waitUntil: 'load' });
        out.cover = join(dir, 'Cover letter.pdf');
        await writeFile(out.cover, await pdfPage.pdf({ format: 'A4' }));
      }
    } finally {
      await pdfPage.close().catch(() => undefined);
    }
    return out;
  }

  private async fill(page: Page, f: Fill, files: { resume?: string; cover?: string }) {
    const el = page.locator(f.selector).first();
    if (f.kind === 'text') {
      await el.fill(f.value);
      return;
    }
    if (f.kind === 'file') {
      const path = files[f.file];
      if (!path) throw new Error('file not rendered');
      await el.setInputFiles(path);
      return;
    }
    if (f.kind === 'check') {
      await el.check({ force: true });
      return;
    }
    if (f.kind === 'option') {
      if (f.field === 'select') await el.selectOption({ value: f.value });
      else await el.click({ force: true });
      return;
    }
    // Location autocompletes: type the CV value and take a suggestion only if it contains what we typed.
    await el.click();
    await el.fill(f.value);
    await page.waitForTimeout(1500);
    const option = page.getByRole('option').filter({ hasText: new RegExp(f.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first();
    if (await option.isVisible().catch(() => false)) await option.click();
    else throw new Error(`no suggestion matched "${f.value}"`);
  }
}
