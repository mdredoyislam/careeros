#!/usr/bin/env node
// Local stand-in for Greenhouse, Lever, Ashby and Workable job forms, for testing auto-apply without reaching a real employer.
// Serves simple forms shaped like each ATS's markup, records every submission (fields + uploaded file names/sizes) and
// shows the site's usual confirmation. Start it, set APPLY_SANDBOX_URL=http://localhost:4600 on the API (not in production),
// and job URLs on those ATS hosts open here instead.
//   node scripts/ats-sandbox.mjs            # :4600, submissions in /tmp/ats-sandbox/submissions.jsonl
//   GET /submissions                         # what was received, as JSON
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const busboy = require('busboy');
const PORT = Number(process.env.ATS_SANDBOX_PORT || 4600);
const DIR = process.env.ATS_SANDBOX_DIR || '/tmp/ats-sandbox';
const LOG = `${DIR}/submissions.jsonl`;
mkdirSync(DIR, { recursive: true });

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:15px system-ui;max-width:640px;margin:32px auto;padding:0 16px}label{display:block;margin:12px 0 4px}input,textarea,select{width:100%;padding:6px;box-sizing:border-box}
button{margin-top:16px;padding:8px 16px}.note{background:#fffbe6;border:1px solid #e6d58a;padding:8px;font-size:13px}</style></head>
<body><p class="note">CareerOS test sandbox. Nothing here reaches a real employer.</p>${body}</body></html>`;

// Each form mirrors the markup the agent's scanner reads on the real site (see src/apply/sites/*.ts and fixtures/).
const FORMS = {
  greenhouse: (job) => `<h1>${esc(job)}</h1><form id="application-form" method="post" enctype="multipart/form-data" action="">
  <label id="first_name-label" for="first_name">First Name*</label><input id="first_name" name="first_name" aria-required="true">
  <label id="last_name-label" for="last_name">Last Name*</label><input id="last_name" name="last_name" aria-required="true">
  <label id="email-label" for="email">Email*</label><input id="email" name="email" type="email" aria-required="true">
  <label id="phone-label" for="phone">Phone</label><input id="phone" name="phone">
  <label id="question_1-label" for="question_1">LinkedIn Profile</label><input id="question_1" name="linkedin">
  <div role="group" aria-labelledby="upload-label-resume" aria-required="true"><div id="upload-label-resume">Resume/CV*</div><input id="resume" name="resume" type="file"></div>
  <div role="group" aria-labelledby="upload-label-cover_letter"><div id="upload-label-cover_letter">Cover Letter</div><input id="cover_letter" name="cover_letter" type="file"></div>
  <button type="submit">Submit application</button></form>`,
  lever: (job) => `<h1>${esc(job)}</h1><form id="application-form" method="post" enctype="multipart/form-data" action=""><ul>
  <li class="application-question resume"><label><div class="application-label">Resume/CV <span class="required">✱</span></div><input name="resume" type="file" required></label></li>
  <li class="application-question"><label><div class="application-label">Full name <span class="required">✱</span></div><input name="name" required></label></li>
  <li class="application-question"><label><div class="application-label">Email <span class="required">✱</span></div><input name="email" type="email" required></label></li>
  <li class="application-question"><label><div class="application-label">Phone</div><input name="phone"></label></li>
  <li class="application-question"><label><div class="application-label">LinkedIn URL</div><input name="urls[LinkedIn]"></label></li>
  <li class="application-question"><label><div class="application-label">Additional information</div><textarea name="comments"></textarea></label></li>
  </ul><button type="submit">Submit application</button></form>`,
  ashby: (job) => `<h1>${esc(job)}</h1><form method="post" enctype="multipart/form-data" action="">
  <div class="ashby-application-form-field-entry" data-field-path="_systemfield_name"><label class="question-title _required_x">Name</label><input id="_systemfield_name" name="_systemfield_name" required></div>
  <div class="ashby-application-form-field-entry" data-field-path="_systemfield_email"><label class="question-title _required_x">Email</label><input id="_systemfield_email" name="_systemfield_email" type="email" required></div>
  <div class="ashby-application-form-field-entry" data-field-path="_systemfield_resume"><label class="question-title _required_x">Resume</label><input id="_systemfield_resume" name="_systemfield_resume" type="file" required></div>
  <div class="ashby-application-form-field-entry" data-field-path="linkedin"><label class="question-title">LinkedIn Profile</label><input id="linkedin" name="linkedin"></div>
  <button type="submit">Submit Application</button></form>`,
  workable: (job, extra) => `<h1>${esc(job)}</h1><form method="post" enctype="multipart/form-data" action="" data-ui="application-form">
  <span id="firstname_label">First name</span><input id="firstname" name="firstname" aria-labelledby="firstname_label" aria-required="true" required>
  <span id="lastname_label">Last name</span><input id="lastname" name="lastname" aria-labelledby="lastname_label" aria-required="true" required>
  <span id="email_label">Email</span><input id="email" name="email" type="email" aria-labelledby="email_label" aria-required="true" required>
  <span id="phone_label">Phone</span><input id="phone" name="phone" aria-labelledby="phone_label">
  <span id="resume_label">Resume</span><input data-ui="resume" id="resume" name="resume" type="file" aria-labelledby="resume_label" required>
  <span id="cover_label">Cover letter</span><textarea id="cover" name="cover_letter" aria-labelledby="cover_label"></textarea>
  ${extra}
  <button type="submit" data-ui="apply-button">Submit application</button></form>`,
};
const THANKS = {
  greenhouse: 'Thank you for applying.',
  lever: 'Application submitted! Thanks for applying.',
  ashby: 'Thank you for applying! We have received your application.',
  workable: 'Thank you for your application.',
};

function receive(req) {
  return new Promise((resolve, reject) => {
    const fields = {};
    const files = [];
    const bb = busboy({ headers: req.headers, limits: { fileSize: 10 * 1024 * 1024, files: 5, fields: 50 } });
    bb.on('field', (k, v) => { fields[k] = v.slice(0, 5000); });
    bb.on('file', (k, stream, info) => {
      let size = 0;
      let head = Buffer.alloc(0);
      stream.on('data', (d) => { size += d.length; if (head.length < 5) head = Buffer.concat([head, d]).subarray(0, 5); });
      stream.on('end', () => files.push({ field: k, name: info.filename, type: info.mimeType, size, pdf: head.toString('latin1') === '%PDF-' }));
    });
    bb.on('close', () => resolve({ fields, files }));
    bb.on('error', reject);
    req.pipe(bb);
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/submissions') {
    const rows = existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(rows, null, 2));
    return;
  }
  const [site, host, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!FORMS[site]) { res.writeHead(404).end('Unknown sandbox site'); return; }
  const path = `/${rest.join('/')}`;
  // A job whose path contains "question" asks a custom question the CV can't answer (the agent must stop).
  const extra = /question/i.test(path) ? '<span id="q1_label">What are your salary expectations?</span><input id="q1" name="salary" aria-labelledby="q1_label" aria-required="true" required>' : '';
  const job = `Test job on ${host}${path}`;
  if (req.method === 'POST') {
    try {
      const got = await receive(req);
      appendFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), site, host, path, ...got })}\n`);
      console.log(`[sandbox] ${site} ${path}: ${Object.keys(got.fields).length} fields, ${got.files.length} file(s)`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page('Thanks', `<h1>${THANKS[site]}</h1><p>${esc(job)}</p>`));
    } catch (e) {
      res.writeHead(400).end(String(e.message));
    }
    return;
  }
  // A job whose path contains "captcha" shows a visible bot check in front of the form (the agent must not try to solve it).
  if (/captcha/i.test(path)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page('Just a moment...', '<h1>Verify you are human</h1><p>Checking your browser before accessing the site.</p>'));
    return;
  }
  const form = site === 'workable' ? FORMS.workable(job, extra) : FORMS[site](job);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(job, form));
}).listen(PORT, '127.0.0.1', () => console.log(`ATS sandbox on http://localhost:${PORT} (submissions: ${LOG})`));
