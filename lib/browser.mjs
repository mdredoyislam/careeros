// Dedicated Chrome profile exposed over CDP. Both the Playwright MCP (used by the AI)
// and our local login/CV tools attach to the SAME browser, so sessions are shared.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { P, CDP_URL, CDP_PORT } from './paths.mjs';

export async function cdpAlive() {
  try {
    const r = await fetch(`${CDP_URL}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

export async function ensureBrowser() {
  if (await cdpAlive()) return;
  const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!fs.existsSync(chromePath)) throw new Error(`Chrome not found at ${chromePath}; set CHROME_PATH in .env`);
  const child = spawn(chromePath, [
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${P.chromeProfile}`,
    '--no-first-run', '--no-default-browser-check',
    ...(process.env.CHROME_HEADLESS === '1' ? ['--headless=new'] : []),
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 40; i++) {
    if (await cdpAlive()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Chrome did not expose CDP in time');
}

export async function connect() {
  await ensureBrowser();
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0] || (await browser.newContext());
  return { browser, context };
}
