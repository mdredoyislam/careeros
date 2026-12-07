// Log into all (or the given) platforms using .env credentials.
// Finish any 2FA/captcha in the Chrome window, then run again.
import { loginPlatform, PLATFORM_INFO } from '../lib/platforms.mjs';

const list = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLATFORM_INFO);
for (const p of list) {
  try {
    const r = await loginPlatform(p);
    console.log(`${p.padEnd(10)} ${r.status}${r.message ? ' — ' + r.message : ''}`);
  } catch (e) {
    console.log(`${p.padEnd(10)} error — ${e.message}`);
  }
}
