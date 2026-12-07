// Platform definitions + credential-based login. Credentials are read from .env here
// and typed straight into the page; they are never returned to the AI model.
import { connect } from './browser.mjs';
import { DEVTEST } from './paths.mjs';

const env = (k) => (process.env[k] || '').trim();

export const PLATFORM_INFO = {
  facebook: {
    home: 'https://www.facebook.com/',
    login: 'https://www.facebook.com/login',
    authCookie: 'c_user', cookieDomain: 'facebook.com',
    creds: () => ({ user: env('FACEBOOK_EMAIL'), pass: env('FACEBOOK_PASSWORD') }),
  },
  twitter: {
    home: 'https://x.com/home',
    login: 'https://x.com/i/flow/login',
    authCookie: 'auth_token', cookieDomain: 'x.com',
    creds: () => ({ user: env('TWITTER_USERNAME') || env('TWITTER_EMAIL'), alt: env('TWITTER_USERNAME'), pass: env('TWITTER_PASSWORD') }),
  },
  linkedin: {
    home: 'https://www.linkedin.com/feed/',
    login: 'https://www.linkedin.com/login',
    authCookie: 'li_at', cookieDomain: 'linkedin.com',
    creds: () => ({ user: env('LINKEDIN_EMAIL'), pass: env('LINKEDIN_PASSWORD') }),
  },
  bdjobs: {
    home: 'https://mybdjobs.bdjobs.com/jobseeker-panel/',
    login: 'https://mybdjobs.bdjobs.com/jobseeker-panel/signin',
    authCookie: null, cookieDomain: 'bdjobs.com',
    creds: () => ({ user: env('BDJOBS_USERNAME'), pass: env('BDJOBS_PASSWORD') }),
  },
  glassdoor: {
    home: 'https://www.glassdoor.com/member/home/index.htm',
    login: 'https://www.glassdoor.com/profile/login_input.htm',
    authCookie: null, cookieDomain: 'glassdoor.com',
    creds: () => ({ user: env('GLASSDOOR_EMAIL'), pass: env('GLASSDOOR_PASSWORD') }),
  },
  // Local mock job board, only in devtest mode (scripts/devtest.mjs).
  ...(DEVTEST ? { devtest: {
    home: 'http://127.0.0.1:4399/jobs',
    login: 'http://127.0.0.1:4399/login',
    authCookie: 'devtest_session', cookieDomain: '127.0.0.1',
    creds: () => ({ user: env('DEVTEST_USER'), pass: env('DEVTEST_PASSWORD') }),
  } } : {}),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function firstVisible(page, selectors, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const s of selectors) {
      const loc = page.locator(s).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    await sleep(300);
  }
  return null;
}

async function typeInto(page, selectors, value) {
  const el = await firstVisible(page, selectors);
  if (!el) return false;
  await el.click();
  await el.fill('');
  await el.pressSequentially(value, { delay: 40 + Math.random() * 60 });
  return true;
}

async function clickText(page, names) {
  for (const n of names) {
    const b = page.getByRole('button', { name: n, exact: false }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); return true; }
  }
  return false;
}

const USER_SEL = ['input[autocomplete="username"]', 'input[type="email"]', 'input[name="email"]', '#email', '#username',
  'input[name="username"]', 'input[name="userName"]', 'input[formcontrolname*="user" i]', 'input[placeholder*="mail" i]',
  'input[placeholder*="user" i]', 'input[placeholder*="mobile" i]', 'input[type="text"]'];
const PASS_SEL = ['input[type="password"]'];
const NEXT = [/^next$/i, /continue with email/i, /^continue$/i, /next/i];
const SUBMIT = [/^log in$/i, /^sign in$/i, /^login$/i, /log in/i, /sign in/i, /continue/i];

export async function isLoggedIn(context, platform) {
  const info = PLATFORM_INFO[platform];
  if (info.authCookie) {
    const cookies = await context.cookies();
    return cookies.some((c) => c.name === info.authCookie && c.domain.includes(info.cookieDomain) && c.value);
  }
  // No reliable cookie known: open home and see whether we get bounced to a login page.
  const page = await context.newPage();
  try {
    await page.goto(info.home, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(2500);
    const url = page.url();
    const hasPw = await page.locator('input[type="password"]').first().isVisible().catch(() => false);
    return !/login|signin|sign-in/i.test(url) && !hasPw;
  } finally { await page.close(); }
}

export async function loginPlatform(platform) {
  const info = PLATFORM_INFO[platform];
  if (!info) throw new Error(`unknown platform ${platform}`);
  const { browser, context } = await connect();
  try {
    if (await isLoggedIn(context, platform)) return { platform, status: 'already_logged_in' };
    const { user, pass, alt } = info.creds();
    if (!user || !pass) return { platform, status: 'missing_credentials', message: `Fill ${platform.toUpperCase()}_* in .env` };

    const page = await context.newPage();
    await page.goto(info.login, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(2000);

    if (!(await typeInto(page, USER_SEL, user))) {
      return { platform, status: 'needs_human', message: 'Login form not found (captcha/consent page?). Finish login in the Chrome window, then re-check.' };
    }
    // Multi-step forms (X, Glassdoor, sometimes bdjobs): press Next until password appears.
    for (let step = 0; step < 3 && !(await firstVisible(page, PASS_SEL, 1500)); step++) {
      if (!(await clickText(page, NEXT))) await page.keyboard.press('Enter');
      await sleep(2500);
      // X sometimes asks to confirm username/phone
      const confirm = page.locator('input[data-testid="ocfEnterTextTextInput"]').first();
      if (alt && (await confirm.isVisible().catch(() => false))) {
        await confirm.pressSequentially(alt, { delay: 50 });
        await page.keyboard.press('Enter');
        await sleep(2500);
      }
    }
    if (!(await typeInto(page, PASS_SEL, pass))) {
      return { platform, status: 'needs_human', message: 'Password field not reached. Complete login manually in the Chrome window.' };
    }
    if (!(await clickText(page, SUBMIT))) await page.keyboard.press('Enter');
    await sleep(6000);

    if (await isLoggedIn(context, platform)) return { platform, status: 'logged_in' };
    return { platform, status: 'needs_human', message: '2FA / captcha / checkpoint likely. Complete it in the Chrome window, then run login again.' };
  } finally {
    await browser.close().catch(() => {}); // disconnects CDP only; Chrome keeps running
  }
}
