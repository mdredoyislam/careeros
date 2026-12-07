#!/usr/bin/env node
// Runs one headless Claude Code task with only the career + browser MCP servers.
// Usage: node scripts/agent.mjs <jobs|profile|content|engage|execute> [--budget 3]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, P, CDP_URL } from '../lib/paths.mjs';
import { ensureBrowser } from '../lib/browser.mjs';

const TASKS = ['jobs', 'profile', 'content', 'engage', 'execute'];
const task = process.argv[2];
if (!TASKS.includes(task)) {
  console.error(`usage: agent.mjs <${TASKS.join('|')}> [--budget USD]`);
  process.exit(1);
}
const bi = process.argv.indexOf('--budget');
const budget = bi > 0 ? process.argv[bi + 1] : '3';

const ei = process.argv.indexOf('--extra');
const extra = ei > 0 ? fs.readFileSync(process.argv[ei + 1], 'utf8') : '';

const rules = fs.readFileSync(path.join(ROOT, 'prompts', '_rules.md'), 'utf8') + (extra ? `\n\n${extra}` : '');
const prompt = fs.readFileSync(path.join(ROOT, 'prompts', `${task}.md`), 'utf8');

await ensureBrowser();

// Build the MCP config at runtime so CDP port and state dir (SA_HOME) always match this run.
const passEnv = Object.fromEntries(['SA_HOME', 'SA_DEVTEST', 'CDP_PORT', 'CHROME_PATH', 'CHROME_HEADLESS', 'DEVTEST_USER', 'DEVTEST_PASSWORD']
  .filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const mcpConfig = path.join(P.logs, 'mcp.runtime.json');
fs.writeFileSync(mcpConfig, JSON.stringify({
  mcpServers: {
    career: { command: process.execPath, args: [path.join(ROOT, 'mcp', 'career-server.mjs')], env: passEnv },
    browser: {
      command: process.execPath,
      // cwd = state dir, so browser_file_upload may only read files there (CVs); --ignore-roots keeps it that way.
      args: [path.join(ROOT, 'node_modules', '@playwright', 'mcp', 'cli.js'), '--cdp-endpoint', CDP_URL, '--output-dir', path.join(P.logs, 'playwright'), '--ignore-roots'],
      cwd: P.home,
    },
  },
}, null, 2));

// Only the two MCP servers; no shell, file edits, web fetch, or arbitrary JS in the page.
const args = [
  '-p', `${prompt}\n\nToday is ${new Date().toString()}.`,
  '--append-system-prompt', rules,
  '--mcp-config', mcpConfig, '--strict-mcp-config',
  '--allowedTools', 'mcp__career', 'mcp__browser',
  '--disallowedTools', 'Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch',
  'mcp__browser__browser_evaluate', 'mcp__browser__browser_run_code',
  '--permission-mode', 'dontAsk',
  '--max-budget-usd', budget,
  '--output-format', 'text',
];
if (process.env.AGENT_MODEL) args.push('--model', process.env.AGENT_MODEL);

const logFile = path.join(P.logs, `${new Date().toISOString().replace(/[:.]/g, '-')}-${task}.log`);
const log = fs.createWriteStream(logFile);
console.log(`[agent] task=${task} budget=$${budget} log=${path.relative(ROOT, logFile)}`);

const child = spawn('claude', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (d) => { process.stdout.write(d); log.write(d); });
child.stderr.on('data', (d) => { process.stderr.write(d); log.write(d); });
child.on('close', (code) => { log.end(); process.exit(code ?? 1); });
