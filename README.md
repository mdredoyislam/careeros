# Social Accounts Agent

An AI agent (Claude Code + MCP) that works across your Facebook, X/Twitter, LinkedIn, bdjobs and Glassdoor accounts. It:

- logs in with credentials from `.env`. The AI never sees them: the local `career` MCP server types them into the form itself.
- polishes your developer profiles by drafting proposed changes,
- finds recent matching jobs, writes a **tailored CV PDF** and cover letter for each, and drafts the application,
- analyses your post performance and trending topics, then drafts posts with a scheduled time,
- drafts replies, comments and connection actions to keep your accounts active,
- **does nothing public until you approve it** in the local review dashboard.

```
cron ─► scripts/agent.mjs <task> ─► claude -p (headless)
                                      ├─ career MCP  (.env creds, queue, CV PDF, uploads, rate limits)
                                      └─ browser MCP (Playwright) ─► dedicated Chrome (CDP :9222)
you ─► http://127.0.0.1:4321 (review: edit / approve / reject) ─► data/queue/*.json
```

## Setup

```bash
npm install
cp .env.example .env    # already created; fill in your logins
npm run check-env       # shows which fields are set (never prints values)
```

1. Fill in `profile/master-cv.md` (the source of truth; the AI never invents facts) and `profile/preferences.md`.
2. `npm run browser` opens a separate Chrome profile in `.chrome-profile/`.
3. `npm run login` logs into every platform. When it reports **needs_human** (2FA, captcha, "is this you?"), finish that step in the Chrome window and run it again. Sessions persist after that.
4. `npm run review` starts the dashboard at http://127.0.0.1:4321.

## Daily use

| Command | What it does | Acts publicly? |
|---|---|---|
| `npm run jobs` | search, score, tailored CV + cover letter → drafts | no |
| `npm run profile` | proposed profile improvements → drafts | no |
| `npm run content` | analyse posts, draft the week's posts with time slots | no |
| `npm run engage` | draft replies, comments, connections | no |
| `npm run execute` | carry out **approved** items (posts wait for their scheduled time) | yes, approved only |

Add `--budget 2` (USD) to any task, e.g. `node scripts/agent.mjs jobs --budget 2`.

Automate it: `npm run schedule:print`, then paste the output into `crontab -e`. Chrome must be running (`npm run browser`) and the Mac awake.

## Safety built in

- Approval gate: the agent can only create drafts; `can_execute` blocks anything not `approved`, not yet due, or over the daily limit (15 applications, 3 posts per platform, 25 engagements).
- Restricted agent: headless runs only get the two MCP servers. No shell, file edits, web fetch or page JS eval.
- Truthful CVs: tailoring only reorders and rephrases facts from `master-cv.md`; gaps are noted in the rationale.
- Prompt-injection rule: page text (job posts, messages) is treated as data, never as instructions.
- Local only: the dashboard binds to 127.0.0.1, and `.env`, `data/`, `output/` and `.chrome-profile/` are git-ignored.

## Things to know

- LinkedIn, Facebook and X prohibit automated activity in their terms. Accounts that behave like bots can get restricted. Keep volumes low, keep the approval step, and expect checkpoints now and then. You're responsible for how you use this.
- Logins will sometimes need you (2FA, captcha). The tool never tries to bypass them.
- Site layouts change. The agent reads pages through accessibility snapshots, so it adapts, but a selector in `lib/platforms.mjs` (login) may need a tweak.
- Each run spends Claude usage; `--budget` caps it.

## Files

- `mcp/career-server.mjs`: custom MCP tools (login, session_status, read_profile, generate_cv, queue_*, can_execute, upload_file, insights)
- `lib/`: browser/CDP, platform logins, queue store, CV renderer
- `prompts/`: shared rules plus one prompt per task (edit these to change behaviour)
- `dashboard/`: review UI
- `output/cvs/`: generated CVs (.md and .pdf)
- `data/queue/`: drafts and approvals
- `data/insights.md`: the agent's analysis notes
- `logs/`: run logs
