// Prints a crontab block you can install with `crontab -e`. Adjust times to taste.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/paths.mjs';

// Resolve real paths so cron doesn't depend on per-shell dirs (e.g. fnm multishells).
const node = fs.realpathSync(process.execPath);
const claude = execSync('command -v claude', { encoding: 'utf8' }).trim(); // keep the symlink: target isn't named "claude"
const PATH = [...new Set([path.dirname(node), path.dirname(claude), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])].join(':');
const run = (task, budget) =>
  `cd "${ROOT}" && PATH="${PATH}" "${node}" scripts/agent.mjs ${task} --budget ${budget} >> logs/cron.log 2>&1`;

console.log(`# --- social-accounts-agent ---
# Jobs: twice daily (drafts only)
0 9,17 * * *    ${run('jobs', 4)}
# Engagement drafts: daily
30 12 * * *     ${run('engage', 2)}
# Content analysis + next week's post drafts: Sunday night
0 21 * * 0      ${run('content', 3)}
# Profile review: 1st of each month
0 10 1 * *      ${run('profile', 3)}
# Execute approved items (posts go out at their scheduled time): every 30 min, 08:00-23:30
*/30 8-23 * * * ${run('execute', 3)}
`);
