// Shows which credentials are filled in .env (never prints the values).
import '../lib/paths.mjs';

const KEYS = [
  'FACEBOOK_EMAIL', 'FACEBOOK_PASSWORD', 'TWITTER_USERNAME', 'TWITTER_PASSWORD',
  'LINKEDIN_EMAIL', 'LINKEDIN_PASSWORD', 'BDJOBS_USERNAME', 'BDJOBS_PASSWORD',
  'GLASSDOOR_EMAIL', 'GLASSDOOR_PASSWORD',
];
for (const k of KEYS) console.log(`${k.padEnd(20)} ${process.env[k] ? 'set' : '—'}`);
