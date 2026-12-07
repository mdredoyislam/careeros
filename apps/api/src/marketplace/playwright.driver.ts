// Real BrowserDriver: plain playwright-core driving the installed Google Chrome. No stealth, no fingerprint changes,
// no CAPTCHA solving, no proxies, no hidden automation flags: Chrome runs with Playwright's defaults and the site sees
// an automated Chrome. Each run gets a throwaway profile under os.tmpdir() that is deleted once storageState is exported,
// so cookies never sit on disk in plaintext.
import { Injectable, Logger } from '@nestjs/common';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import type { BrowserDriver, DriverRun, InteractiveOptions, ProfileUpdate, StorageState } from './driver';
import { NeedsUserError, type LoginHelpers, type Site, type SiteModule } from './sites/common';
import { fiverr } from './sites/fiverr';
import { upwork } from './sites/upwork';

const SITES: Record<Site, SiteModule> = { UPWORK: upwork, FIVERR: fiverr };
const RUN_TIMEOUT_MS = 8 * 60_000;

export const headless = () => process.env.MARKET_HEADLESS === 'true';

@Injectable()
export class PlaywrightDriver implements BrowserDriver {
  private log = new Logger('MarketBrowser');

  /** One Chrome with a temporary profile; always closed and its directory removed, whatever happens. */
  private async withContext<T>(state: StorageState | null, opts: { headless: boolean }, fn: (ctx: BrowserContext, page: Page) => Promise<T>): Promise<T> {
    const { chromium } = await import('playwright-core');
    const dir = await mkdtemp(join(tmpdir(), 'careeros-market-'));
    let ctx: BrowserContext | null = null;
    try {
      ctx = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: opts.headless, viewport: null });
      if (state) await ctx.setStorageState(JSON.parse(state));
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      page.setDefaultTimeout(30_000);
      return await fn(ctx, page);
    } finally {
      await ctx?.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch((e: Error) => this.log.warn(`could not remove a temp profile: ${e.message}`));
    }
  }

  private async exportState(ctx: BrowserContext): Promise<StorageState> {
    return JSON.stringify(await ctx.storageState());
  }

  /** Signed-in page for the site: restores the session, falls back to the saved password (+ Gmail code). */
  private async ensureLoggedIn(site: SiteModule, page: Page, h: LoginHelpers) {
    if (await site.isLoggedIn(page)) return;
    const c = await site.detectChallenge(page);
    if (c) throw new NeedsUserError(c.message, await page.screenshot().catch(() => null));
    await site.login(page, h);
    if (!(await site.isLoggedIn(page))) throw new NeedsUserError(`Could not confirm the ${site.site === 'UPWORK' ? 'Upwork' : 'Fiverr'} sign-in. Use "Open browser to fix".`, await page.screenshot().catch(() => null));
  }

  private async automated<T>(siteKey: Site, state: StorageState | null, h: LoginHelpers, fn: (page: Page) => Promise<T>): Promise<DriverRun<T>> {
    const site = SITES[siteKey];
    return this.withContext(state, { headless: headless() }, async (ctx, page) => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The browser run took too long and was stopped')), RUN_TIMEOUT_MS); });
      try {
        const value = await Promise.race([(async () => { await this.ensureLoggedIn(site, page, h); return fn(page); })(), timeout]);
        return { value, storageState: await this.exportState(ctx) };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async interactive(siteKey: Site, o: InteractiveOptions): Promise<StorageState> {
    const site = SITES[siteKey];
    const name = siteKey === 'UPWORK' ? 'Upwork' : 'Fiverr';
    // The user drives this window, so it is always visible, even when automated runs are headless.
    return this.withContext(o.storageState, { headless: false }, async (ctx, page) => {
      let closed = false;
      ctx.on('close', () => { closed = true; });
      page.on('close', () => { if (ctx.pages().length === 0) closed = true; });
      await page.goto(o.startUrl ?? (o.mode === 'login' && !o.storageState ? site.loginUrl : site.homeUrl), { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
      const deadline = Date.now() + o.timeoutMs;
      let last: StorageState | null = null;
      while (Date.now() < deadline && !closed) {
        await new Promise((r) => setTimeout(r, 2000));
        const current = ctx.pages().at(-1);
        if (!current || closed) break;
        const html = await current.content().catch(() => '');
        const signedIn = site.looksLoggedIn(html, current.url());
        // Snapshot while signed in, so closing the window still saves the latest good state.
        if (signedIn) last = await this.exportState(ctx).catch(() => last);
        if (signedIn && o.mode === 'login') return last!;
      }
      if (last) return last;
      throw new NeedsUserError(closed ? `The window was closed before ${name} showed you as signed in. Nothing was saved.` : `Timed out waiting for you to sign in to ${name}. Nothing was saved.`);
    });
  }

  searchUpwork(state: StorageState | null, query: string, h: LoginHelpers) {
    return this.automated('UPWORK', state, h, (page) => upwork.searchJobs(page, query));
  }

  submitProposal(state: StorageState | null, p: Parameters<typeof upwork.submitProposal>[1], h: LoginHelpers) {
    return this.automated('UPWORK', state, h, (page) => upwork.submitProposal(page, p));
  }

  updateGig(state: StorageState | null, p: Parameters<typeof fiverr.updateGig>[1], h: LoginHelpers) {
    return this.automated('FIVERR', state, h, (page) => fiverr.updateGig(page, p));
  }

  updateProfile(state: StorageState | null, u: ProfileUpdate, h: LoginHelpers) {
    return u.site === 'UPWORK'
      ? this.automated('UPWORK', state, h, (page) => upwork.updateProfile(page, u.payload))
      : this.automated('FIVERR', state, h, (page) => fiverr.updateProfile(page, u.payload));
  }
}
