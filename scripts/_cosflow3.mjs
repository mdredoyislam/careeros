import { chromium } from 'playwright-core';
const B = 'http://localhost:3000', OUT = '/tmp/cosshots3', errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`${page.url()} :: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/401|Failed to load resource/.test(m.text())) errors.push(`${page.url()} :: ${m.text()}`); });
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });
const email = `flow3-${Date.now()}@careeros.test`;
await page.goto(`${B}/register`);
await page.fill('#name', 'Ayesha Rahman'); await page.fill('#email', email); await page.fill('#password', 'Str0ng-Passw0rd');
await page.click('button[type=submit]'); await page.waitForURL(/\/w\//); await page.waitForTimeout(800);
const ws = page.url().match(/\/w\/([^/]+)/)[1];
for (const [n, p] of [['1-agent', 'agent'], ['2-discover', 'discover'], ['3-connections', 'connections'], ['4-billing', 'billing']]) {
  await page.goto(`${B}/w/${ws}/${p}`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(600); await shot(n);
}
// open new saved search dialog
await page.goto(`${B}/w/${ws}/discover`); await page.waitForLoadState('networkidle');
const btn = page.getByRole('button', { name: /new search|create|saved search/i }).first();
if (await btn.count()) { await btn.click(); await page.waitForTimeout(800); await shot('5-search-dialog'); await page.keyboard.press('Escape'); }
await page.setViewportSize({ width: 390, height: 844 });
for (const p of ['agent', 'discover', 'connections', 'billing', 'content']) {
  await page.goto(`${B}/w/${ws}/${p}`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
  console.log(`mobile ${p}: scrollWidth=${await page.evaluate(() => document.documentElement.scrollWidth)}`);
}
await page.emulateMedia({ colorScheme: 'dark' });
await page.goto(`${B}/w/${ws}/discover`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500); await shot('6-discover-mobile-dark');
await page.setViewportSize({ width: 1360, height: 900 });
await page.goto(`${B}/w/${ws}/agent`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500); await shot('7-agent-dark');
console.log('ERRORS', JSON.stringify(errors, null, 1));
await browser.close();
