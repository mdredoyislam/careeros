// Fixtures for the marketplace unit specs.
// Real captures (2026-12-06, public, no account): upwork-public-jobs.html, upwork-cloudflare.html, fiverr-perimeterx.html.
// Everything below is SYNTHETIC: written from the sites' documented flow (email -> password -> code) because the
// logged-in pages could not be fetched without an account. They pin our parsers' behaviour, not the sites' markup.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GmailMessage } from '../gmail-code';

export const real = (name: 'upwork-public-jobs.html' | 'upwork-cloudflare.html' | 'fiverr-perimeterx.html') => readFileSync(join(__dirname, name), 'utf8');

const page = (body: string, title = 'Upwork') => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

export const upworkLoginUsername = page(`<form><h1>Log in to Upwork</h1>
<label for="login_username">Username or Email</label><input id="login_username" name="login[username]" type="text" autocomplete="username">
<button id="login_password_continue" type="submit">Continue</button><a href="/nx/signup/">Sign up</a></form>`);
export const upworkLoginPassword = page(`<form><h1>Welcome</h1>
<label for="login_password">Password</label><input id="login_password" name="login[password]" type="password">
<button id="login_control_continue" type="submit">Log in</button></form>`);
export const upworkLoginCode = page(`<form><h1>Verify it's you</h1><p>We sent a 6-digit code to r***@gmail.com. Enter the code below.</p>
<input id="deviceAuthOtp_otp" autocomplete="one-time-code" inputmode="numeric"><button type="submit">Verify</button></form>`);
export const upworkLoginSecurityQ = page(`<form><h1>Answer your security question</h1>
<label for="login_answer">What was the name of your first pet?</label><input id="login_answer" type="password"><button>Continue</button></form>`);
export const upworkLoginWrong = page(`<form><div role="alert">Oops! Password is incorrect.</div>
<input id="login_password" name="login[password]" type="password"><button>Log in</button></form>`);
export const upworkLoginOdd = page('<main><h1>Something new</h1><p>We are improving sign in.</p></main>');

export const upworkFindWork = page(`<nav><a href="/nx/find-work/">Find work</a><a href="/ab/account-security/logout">Log out</a></nav>
<h1>Jobs you might like</h1>`, 'Find Work - Upwork');
export const upworkPublicHome = page('<nav><a href="/ab/account-security/login">Log in</a><a href="/nx/signup/">Sign up</a></nav><h1>Hire the best</h1>');

/** Logged-in search layout (the "nx" search with data-test hooks, as Upwork's SPA ships it). Synthetic. */
export const upworkSearch = page(`<section data-test="JobsList">
<article data-test="JobTile" data-ev-job-uid="1">
  <small data-test="job-pubilshed-date"><span>Posted</span> <span>2 hours ago</span></small>
  <h2 class="job-tile-title"><a data-test="job-tile-title-link UpLink" href="/jobs/React-TypeScript-dashboard-for-fintech-startup_~021999888777666555444/?referrer_url_path=/nx/search/jobs">React &amp; TypeScript dashboard for fintech startup</a></h2>
  <ul data-test="JobInfo"><li data-test="job-type-label"><strong>Hourly: $30.00 - $55.00</strong></li><li data-test="experience-level">Intermediate</li></ul>
  <div data-test="UpCLineClamp JobDescription"><p>We need a React developer to rebuild our merchant dashboard in TypeScript. Performance matters.</p></div>
</article>
<article data-test="JobTile" data-ev-job-uid="2">
  <small data-test="job-pubilshed-date"><span>Posted</span> <span>yesterday</span></small>
  <h2><a data-test="job-tile-title-link UpLink" href="/jobs/Node-js-API-for-receipts_~01aaaabbbbccccdddd/">Node.js API for receipts</a></h2>
  <ul data-test="JobInfo"><li data-test="is-fixed-price"><strong>Fixed price</strong></li><li data-test="budget">Est. budget: <strong>$500</strong></li></ul>
  <div data-test="UpCLineClamp JobDescription"><p>Build a Node.js service that emails PDF receipts.</p></div>
</article>
<article data-test="JobTile"><h2><a href="/jobs/~021999888777666555444">Duplicate link to the first job</a></h2></article>
<a href="https://evil.example/jobs/~029999999999999999">Off-site link</a>
</section>`, 'React jobs - Upwork');

export const upworkApplyForm = page(`<h1>Submit a proposal</h1>
<div><label id="cover_letter_label">Cover Letter</label><textarea aria-labelledby="cover_letter_label"></textarea></div>
<div><label for="q1">Describe your recent experience with similar projects</label><textarea id="q1"></textarea></div>
<button>Send for 16 Connects</button>`, 'Submit a Proposal - Upwork');
export const upworkApplyAlready = page('<h1>Proposal details</h1><p>You have already submitted a proposal for this job.</p><a href="/ab/proposals/123">View proposal</a>');
export const upworkApplyClosed = page('<h1>This job is no longer available</h1>');
export const upworkSubmitted = page('<div role="status">Your proposal was submitted.</div>');

export const fiverrLoginPicker = page(`<h1>Sign in to your account</h1><button>Continue with Google</button><button>Continue with email/username</button>`, 'Fiverr');
export const fiverrLoginForm = page(`<form><label for="identification">Email or username</label><input id="identification" name="identification">
<label for="password">Password</label><input id="password" name="password" type="password"><button>Continue</button></form>`, 'Fiverr');
export const fiverrLoginCode = page(`<h1>Verify your email</h1><p>We sent you a code. Enter the code to continue.</p><input autocomplete="one-time-code"><button>Submit</button>`, 'Fiverr');
export const fiverrDashboard = page(`<nav><a href="/inbox">Inbox</a><a href="/users/rina_dev/manage_gigs">Gigs</a></nav><h1>Welcome back</h1>`, 'Fiverr');
export const fiverrPublic = page('<nav><a href="/login">Sign in</a><a href="/join">Join</a></nav><h1>Find the right freelance service</h1>', 'Fiverr');
export const fiverrEditor = page(`<h1>Overview</h1><label for="gig-title">Gig title</label><textarea id="gig-title" name="gig[title]">I will build a website</textarea>
<label for="tags">Search tags</label><input id="tags" name="tags"><button>Save &amp; Continue</button>`, 'Edit gig - Fiverr');
export const fiverrNotOwner = page('<h1>Page not found</h1><p>The page you were looking for doesn\'t exist.</p>', 'Fiverr');

// ---- Gmail ----

const enc = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
export function gmail(o: { id: string; from: string; subject: string; at: Date; text?: string; html?: string }): GmailMessage {
  const parts = [
    ...(o.text ? [{ mimeType: 'text/plain', body: { data: enc(o.text) } }] : []),
    ...(o.html ? [{ mimeType: 'text/html', body: { data: enc(o.html) } }] : []),
  ];
  return {
    id: o.id, internalDate: String(o.at.getTime()),
    payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: o.from }, { name: 'Subject', value: o.subject }], parts },
  };
}

export const T0 = new Date('2026-12-06T10:00:00Z');
export const after = (s: number) => new Date(T0.getTime() + s * 1000);

export const upworkCodeMail = gmail({
  id: 'm1', from: 'Upwork <donotreply@upwork.com>', subject: 'Your Upwork verification code', at: after(20),
  html: '<p>Hi Rina,</p><p>Use this code to finish signing in: <strong>482913</strong></p><p>Order #20261206 · Need help? <a href="https://support.upwork.com/">Help</a></p>',
});
export const upworkOldCodeMail = gmail({ id: 'm0', from: 'Upwork <donotreply@upwork.com>', subject: 'Your Upwork verification code', at: new Date(T0.getTime() - 60_000), text: 'Your verification code is 111111' });
export const phishingMail = gmail({ id: 'm2', from: 'Upwork Support <security@upwork-help.com>', subject: 'Verify your account', at: after(30), text: 'Your verification code is 999999 https://upwork-help.com/verify' });
export const fiverrLinkMail = gmail({
  id: 'm3', from: 'Fiverr <no-reply@e.fiverr.com>', subject: 'Confirm your sign in', at: after(25),
  html: '<p>Click to confirm it\'s you.</p><a href="https://www.fiverr.com/unsubscribe?u=1">Unsubscribe</a><a href="https://www.fiverr.com/verify_device?token=abc123&amp;u=9">Confirm sign in</a><a href="https://evil.example/verify?x=1">fake</a>',
});
export const fiverrCodeMail = gmail({ id: 'm4', from: 'Fiverr <no-reply@fiverr.com>', subject: 'Your code', at: after(15), text: 'Hi! 5821 is your Fiverr verification code. It expires in 10 minutes.' });
export const newsletterMail = gmail({ id: 'm5', from: 'Upwork <news@upwork.com>', subject: 'Top tips for 2026', at: after(40), text: 'Earn more in 2026 with these 5 tips. Read more at https://www.upwork.com/resources/tips' });

// ---- profile pages (synthetic, shaped after the sites' public markup; the real logged-in editors are unverified) ----

export const upworkProfileEditor = `<html><head><title>Rina D. - Frontend Engineer - Upwork Freelancer</title></head><body>
<main><section><h2>Frontend Engineer</h2><button aria-label="Edit title" data-test="edit-title">Edit</button></section>
<section><p>I build React apps.</p><button aria-label="Edit overview">Edit</button></section>
<section><h3>Skills</h3><button aria-label="Edit skills">Edit</button><span>React</span></section>
<section><h3>Hourly rate</h3><span>$40.00/hr</span><button aria-label="Edit hourly rate">Edit</button></section></main></body></html>`;

export const upworkProfilePublic = `<html><head><title>Sam K. - Backend Engineer - Upwork Freelancer</title></head><body>
<main><h2>Backend Engineer</h2><p>I build APIs.</p><button>Invite to job</button><button>Hire</button></main></body></html>`;

export const fiverrProfileOwn = `<html><head><title>rina_dev | Profile | Fiverr</title></head><body>
<div class="seller-card"><h1>rina_dev</h1><a href="/inbox">Inbox</a></div>
<section><h3>Description</h3><button aria-label="Edit Description">Edit</button><p>Frontend engineer.</p></section>
<section><h3>Skills</h3><button>Add New</button><button aria-label="Edit skills">Edit</button></section></body></html>`;

export const fiverrProfileOther = `<html><head><title>someone | Profile | Fiverr</title></head><body>
<div class="seller-card"><h1>someone</h1><button>Contact me</button></div><section><h3>Description</h3><p>Designer.</p></section></body></html>`;
