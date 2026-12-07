#!/usr/bin/env node
// "career" MCP server: the AI's only bridge to credentials, the approval queue, CVs and file uploads.
// Credentials are used inside this process and never returned in any tool result.
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { P } from '../lib/paths.mjs';
import * as store from '../lib/store.mjs';
import { loginPlatform, isLoggedIn, PLATFORM_INFO } from '../lib/platforms.mjs';
import { connect } from '../lib/browser.mjs';
import { renderCv } from '../lib/cv.mjs';
import { atsCheck } from '../lib/ats.mjs';

const server = new McpServer({ name: 'career', version: '0.1.0' });
const ok = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const fail = (msg) => ({ content: [{ type: 'text', text: `ERROR: ${msg}` }], isError: true });
const platform = z.enum(store.PLATFORMS);

const { LIMITS } = store;

server.registerTool('login', {
  description: 'Log the shared Chrome browser into a platform using credentials from .env (never exposed to you). Returns status: already_logged_in | logged_in | needs_human | missing_credentials.',
  inputSchema: { platform },
}, async ({ platform }) => {
  try {
    const r = await loginPlatform(platform);
    store.logActivity({ kind: 'login', platform, status: r.status });
    return ok(r);
  } catch (e) { return fail(e.message); }
});

server.registerTool('session_status', {
  description: 'Check which platforms the shared browser is currently logged into.',
  inputSchema: {},
}, async () => {
  const { browser, context } = await connect();
  try {
    const out = {};
    for (const p of Object.keys(PLATFORM_INFO)) out[p] = await isLoggedIn(context, p).catch(() => 'unknown');
    return ok(out);
  } finally { await browser.close().catch(() => {}); }
});

server.registerTool('read_profile', {
  description: 'Read the user master CV (profile/master-cv.md) and preferences (profile/preferences.md). Source of truth — never invent experience not present here.',
  inputSchema: {},
}, async () => {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '(missing)');
  return ok(`# MASTER CV\n\n${read(P.masterCv)}\n\n# PREFERENCES\n\n${read(P.preferences)}`);
});

server.registerTool('generate_cv', {
  description: `Render a tailored CV (Markdown) to PDF in output/cvs/ using the user's chosen ATS-safe template. Use only facts from the master CV; reorder/emphasise for the job.
Keep the standard headings (Summary, Skills, Experience, Projects, Education), one "### Title — Company, City (Mon YYYY – Mon YYYY)" per job, bullets that start with a verb and carry numbers. No tables, images or emoji.
Pass jobText (the job description) to get an ATS report back: score, failed checks, and job keywords the CV is missing. Only add a missing keyword if the master CV supports it truthfully.
Returns pdfPath to attach to an application.`,
  inputSchema: {
    name: z.string().describe('file name, e.g. "acme-senior-react"'), markdown: z.string(),
    jobText: z.string().optional().describe('job description, for the keyword match'),
  },
}, async ({ name, markdown, jobText }) => {
  try {
    const r = await renderCv({ name, markdown });
    const a = atsCheck(markdown, jobText);
    return ok({ ...r, ats: { score: a.score, issues: a.checks.filter((c) => c.state !== 'ok').map((c) => `${c.label}: ${c.detail}`), keywords: a.keywords } });
  } catch (e) { return fail(e.message); }
});

server.registerTool('queue_add', {
  description: `Add a DRAFT action for the user to approve in the dashboard. Nothing is published/applied until approved.
type=job_application payload: { jobUrl, company, role, location, matchScore(0-100), cvPdfPath, coverLetter, answers? }
type=post payload: { text, imagePath?, hashtags? }  (set scheduledFor ISO time for best slot)
type=profile_update payload: { section, current?, proposed }
type=engagement payload: { action: like|comment|connect|follow|reply, targetUrl, text? }
Always give a short rationale. Use dedupeKey (e.g. the job URL) to avoid duplicates.`,
  inputSchema: {
    type: z.enum(store.TYPES), platform, title: z.string(),
    payload: z.record(z.string(), z.any()), rationale: z.string(),
    scheduledFor: z.string().optional(), dedupeKey: z.string().optional(),
  },
}, async (args) => {
  try {
    const r = store.addItem(args);
    store.logActivity({ kind: 'draft', id: r.item.id, type: args.type, platform: args.platform, duplicate: r.duplicate });
    return ok(r.duplicate ? { duplicate: true, id: r.item.id, status: r.item.status } : { id: r.item.id, status: 'pending' });
  } catch (e) { return fail(e.message); }
});

server.registerTool('queue_list', {
  description: 'List queue items, filtered by status/type/platform. Use status=approved to find work to execute.',
  inputSchema: { status: z.enum(store.STATUSES).optional(), type: z.enum(store.TYPES).optional(), platform: platform.optional() },
}, async (f) => ok(store.listItems(f).map(({ history, ...i }) => i)));

server.registerTool('queue_get', { description: 'Get one queue item.', inputSchema: { id: z.string() } },
  async ({ id }) => { const i = store.getItem(id); return i ? ok(i) : fail('not found'); });

server.registerTool('queue_mark', {
  description: 'After executing an APPROVED item, mark it done (with result/url) or failed (with error). Only approved items can be marked.',
  inputSchema: { id: z.string(), status: z.enum(['done', 'failed']), note: z.string() },
}, async ({ id, status, note }) => {
  const item = store.getItem(id);
  if (!item) return fail('not found');
  if (item.status !== 'approved') return fail(`item is ${item.status}, not approved — do not execute it`);
  const updated = store.updateItem(id, { status, result: note }, 'agent', note);
  store.logActivity({ kind: 'executed', id, type: item.type, platform: item.platform, status });
  return ok({ id, status: updated.status });
});

server.registerTool('can_execute', {
  description: 'Call BEFORE executing an approved item. Checks it is approved, its scheduled time has arrived, and daily rate limits are not exceeded.',
  inputSchema: { id: z.string() },
}, async ({ id }) => {
  const item = store.getItem(id);
  if (!item) return fail('not found');
  if (item.status !== 'approved') return ok({ allowed: false, reason: `status is ${item.status}` });
  if (item.scheduledFor && new Date(item.scheduledFor) > new Date()) return ok({ allowed: false, reason: `scheduled for ${item.scheduledFor}` });
  const used = store.doneToday(item.type, item.type === 'engagement' ? null : item.platform);
  if (used >= LIMITS[item.type]) return ok({ allowed: false, reason: `daily limit ${LIMITS[item.type]} for ${item.type} reached` });
  return ok({ allowed: true, item });
});

server.registerTool('upload_file', {
  description: 'FALLBACK ONLY: prefer clicking the upload control and then browser_file_upload. Use this only for a hidden <input type=file> that cannot be clicked, and never while a file chooser is open. Attaches a local file (tailored CV PDF from output/cvs) to a file <input> on the current page of the shared browser. Provide a CSS selector for the input (default input[type=file]) and a substring of the tab URL.',
  inputSchema: { filePath: z.string(), urlContains: z.string(), selector: z.string().optional() },
}, async ({ filePath, urlContains, selector }) => {
  const abs = path.resolve(P.home, filePath);
  const allowed = [P.cvs, P.profile].some((d) => abs.startsWith(d + path.sep));
  if (!allowed || !fs.existsSync(abs)) return fail('file must exist inside output/cvs or profile/');
  const { browser, context } = await connect();
  try {
    const page = context.pages().find((p) => p.url().includes(urlContains));
    if (!page) return fail(`no open tab with URL containing "${urlContains}"`);
    await page.locator(selector || 'input[type="file"]').first().setInputFiles(abs);
    return ok({ attached: abs, page: page.url() });
  } catch (e) { return fail(e.message); } finally { await browser.close().catch(() => {}); }
});

server.registerTool('activity_log', {
  description: 'Recent activity (logins, drafts, executions) — use for analysis of what was posted/applied and to avoid repeating topics.',
  inputSchema: { limit: z.number().optional() },
}, async ({ limit }) => ok(store.readActivity(limit || 100)));

server.registerTool('record_insight', {
  description: 'Save an analysis note (e.g. post engagement numbers, trending topics, job market observations) to data/insights.md for future runs.',
  inputSchema: { note: z.string() },
}, async ({ note }) => {
  fs.appendFileSync(P.insights, `\n## ${new Date().toISOString()}\n${note}\n`);
  return ok('saved');
});

server.registerTool('read_insights', { description: 'Read past analysis notes from data/insights.md.', inputSchema: {} }, async () => {
  const f = P.insights;
  return ok(fs.existsSync(f) ? fs.readFileSync(f, 'utf8').slice(-15000) : '(none yet)');
});

await server.connect(new StdioServerTransport());
