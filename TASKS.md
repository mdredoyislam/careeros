# CareerOS — Tasks

Status legend: `[x]` done and tested · `[ ]` not started

## Phase 1 — Foundation ✅ (completed 2026-12-06)

### Architecture
- [x] npm workspaces monorepo: `apps/api`, `apps/web`, `packages/shared`
- [x] Shared package: RBAC matrix (`can`, `canManageRole`) and API response types, used by both apps
- [x] Environment configuration: root `.env` / `.env.example`, validated at API boot (secrets ≥ 32 chars, no placeholders, access ≠ refresh)

### Backend (NestJS 11)
- [x] PostgreSQL 16 + Prisma 6: User, Workspace, Membership, Session, Invitation, AuditLog
- [x] Initial migration `20261206072446_init` + seed (super admin + "CareerOS HQ" workspace)
- [x] Redis 7 + BullMQ: `system` queue, worker, queue counts and test-job endpoints
- [x] Auth: register, login, logout, me; scrypt passwords; 15 min JWT access cookie + rotating refresh cookie
- [x] Refresh-token replay detection (whole session family revoked), race-safe rotation
- [x] Session checked on every request → logout and suspension apply immediately
- [x] CSRF header check, helmet, rate limiting (10/min on login/register), strict validation
- [x] Multi-tenant workspaces: create, rename, delete, switch; non-members get 404
- [x] RBAC: Owner > Admin > Member > Viewer; no privilege escalation; last-owner protection
- [x] Invitations: hashed single-use token, bound to email, 7-day expiry (link shown in UI)
- [x] Audit log per workspace + platform-wide
- [x] Super Admin API: stats, 14-day signups, users (search, suspend), workspaces (plan), audit, queue health
- [x] `GET /api/health` (db + redis)

### Frontend (Next.js 15, Tailwind 4, shadcn/ui-style Radix components)
- [x] Login and register (with password rules shown inline, safe `?next=` redirects)
- [x] Responsive app shell: sidebar, workspace switcher, mobile drawer, user menu, light/dark/system theme
- [x] Workspace overview: KPIs, setup checklist, recent activity, upcoming modules
- [x] Members: role change, remove/leave, invite dialog, pending invites
- [x] Activity (paginated), Settings (rename, plan, delete with name confirmation)
- [x] Invite accept page
- [x] Super Admin console: overview + signups chart (chart/table) + health/queue, users, workspaces, audit
- [x] `/api/*` proxied through Next → first-party cookies, no CORS

### DevOps
- [x] Docker Compose: postgres + redis (dev); `--profile full` adds api + web containers
- [x] `apps/api/Dockerfile` (runs `prisma migrate deploy` on start), `apps/web/Dockerfile` (Next standalone)
- [x] Images built and smoke-tested: health OK, web → api proxy OK

### Tests (all passing)
| Suite | Tool | Result |
| --- | --- | --- |
| Shared RBAC | node:test | 6 / 6 |
| API unit (password, guard, env, slug) | jest | 10 / 10 |
| API e2e (real Postgres `careeros_test` + Redis) | jest + supertest | 21 / 21 |
| Web (api client, components, utils) | vitest | 11 / 11 |
| Browser flow (desktop, dark, 390px mobile, admin) | playwright script | passed, no JS errors |

`npm test` runs everything. `npm run lint` typechecks all workspaces.

### Known limitations carried into Phase 2
- ~~Invitations are not emailed yet~~ → done in 2.0
- ~~No password reset / email verification~~ → done in 2.0
- ~~Plan is a flag only~~ → limits enforced in 2.1 (payment still manual)

## Phase 2 — Career agent ✅

### 2.0 Foundation ✅
- [x] Email delivery: BullMQ `mail` queue → SMTP (Mailpit in dev, http://localhost:8025), retries with backoff
- [x] Email verification (24 h, single-use, newest link only) + resend + in-app banner
- [x] Forgot / reset password (1 h, single-use, no account enumeration, revokes every session)
- [x] Invitations are emailed (link still shown once to the inviter)
- [x] AiService (Claude `claude-opus-5-5`, structured output, server-side fallback); every feature has an offline path
- [x] AES-256-GCM secret encryption (`ENCRYPTION_KEY`), plan limits (`PLAN_LIMITS`), `connections.manage` / `billing.manage` permissions
- [x] Tests: shared 8/8 · API unit 16/16 · API e2e 26/26 · web 11/11

### 2.1 Modules (built in parallel by separate agents, then merged)
- [x] CV builder: immutable versions, ATS scorer (sections, contact, verbs, metrics, keywords), 3 ATS-safe templates, PDF via print, per-job tailoring (AI on Pro, rules on Free) with a fact guard that strips any company/title/date/skill/number not in the source CV
- [x] Job applications: import by URL (SSRF-guarded, DNS-pinned, 2 MB / 10 s caps, JSON-LD) or paste; keyword match score; cover letter (CV facts only); pipeline DRAFT → PENDING_APPROVAL → APPROVED (admin only) → SUBMITTED (human-marked); timeline + audit
- [x] Content studio: per-platform limits (X 280 w/ URL=23, LinkedIn 3000, FB 63206), variants (AI or templates, numbers not given by the user are dropped), approval gate, BullMQ delayed scheduling with cancel/reschedule → READY + email reminder (never auto-posts)
- [x] Profiles (connections): 8 platforms, write-only encrypted secrets bound to their row, masked usernames, Gmail password rejected (OAuth later), status only — no logins or scraping yet
- [x] Billing and plan enforcement: Free/Pro limits (402 + upgrade prompt), usage meters, owner upgrade request → super-admin approve/decline (emailed), self-downgrade; no payment provider yet
- [x] Tests: shared 8 · API unit 132 · API e2e 88 (5 suites) · web 50 — all passing; browser flow light/dark/390 px, no JS errors

### 2.2 Integrations ✅ (built in parallel by 4 agents, then merged)
- [x] OAuth connectors: Google (Gmail read-only, for job-alert emails) and LinkedIn (OpenID + Share). PKCE, hashed single-use state (10 min), tokens AES-GCM sealed to their row, auto refresh, disconnect revokes. Buttons are disabled until client ids are set
- [x] Job discovery: saved searches over Remotive, Arbeitnow, Greenhouse boards, Lever boards, RSS feeds (SSRF-guarded) and Gmail job-alert emails; dedupe, keyword scoring, leads → "Save as application" (DRAFT)
- [x] Agent runtime: BullMQ `agent` queue, discover → shortlist → draft → notify; 15-min scheduler per saved search; per-search lock; Free/Pro run quotas; drafts are DRAFT only — **the agent never submits or requests approval on your behalf**
- [x] Publisher: LinkedIn posting after approval only when the approver ticks auto-publish for that post; ambiguous failures go to READY ("check LinkedIn first"); manual "Mark published" for X/Facebook/everything else
- [x] Stripe: Checkout + Customer Portal, webhook with signature check on the raw body and idempotent event log; plan follows subscription status. Manual upgrade requests still work when Stripe is not configured
- [x] Live check: real Remotive + Arbeitnow searches return jobs; agent run completes and emails a summary
- [x] Tests: shared 8 · API unit 216 · API e2e 169 · web 97 — all passing; browser flow light/dark/390 px, no JS errors

### 2.3 Agent upgrades ✅ (2026-12-06)
- [x] Bring-your-own AI per workspace: ChatGPT, Claude, Gemini, DeepSeek, Qwen/Ollama or any OpenAI-compatible endpoint; keys write-only and sealed; priority order with fallback → server Claude (Pro) → server free model (`FREE_AI_MODEL`, default local `qwen2.5:3b`) → offline rules. The fact guard checks every model's output
- [x] CV "Write with AI" on the free model for every plan
- [x] CV import: upload PDF / .docx / .txt (5 MB) to create a CV, or "Update from file" to save a new version (file sections replace, missing sections kept, old version restorable). Content-sniffed, PDF parsed in a capped worker; AI parse clamped to the schema and fact-guarded against the file text, offline rules fallback
- [x] X and Facebook Page publishing (OAuth), same approval + per-post auto-publish opt-in as LinkedIn
- [x] New job sources: Ashby, Workable, Jobicy, Himalayas, RemoteOK, Upwork (your own browser session)
- [x] Distributed OAuth refresh lock (Redis), safe across API instances
- [x] Marketplace: Upwork / Fiverr through your installed Chrome and your own login; Gmail reads verification codes; proposals/gigs are drafted and need approval. CAPTCHAs and challenges stop as NEEDS_USER — no solving, no stealth
- [x] Auto-search + "Apply for me": apply queue with Greenhouse / Lever / Ashby / Workable submitters; each application still waits for your approval, then submits; cancel anytime; daily cap (Free 5, Pro 25)
- [x] AI learning (any model): approved cover letters, posts and proposals become per-workspace style examples for the next drafts (last 3, never copied as facts; never shared across workspaces; "Forget examples")
- [x] Web search while drafting (opt-in per workspace): free local SearXNG (`docker compose --profile search up -d searxng`, `WEB_SEARCH_URL`) or Brave (`BRAVE_SEARCH_API_KEY`); snippets only, marked untrusted, never used as candidate facts
- [x] Shared model training (opt-in, off by default): redacted copies (no name/email/phone/links) → super-admin `GET /api/admin/ai-training/export.jsonl` → `apps/api/scripts/train/train.sh` (MLX LoRA on Qwen2.5-3B → Ollama `careeros-qwen`); turning sharing off deletes the copies
- [x] Fix: optional `.env` values (`FREE_AI_*`, `ANTHROPIC_API_KEY`, `APPLY_*`, …) were dropped by config validation; now passed through
- [x] Tests: shared · API unit 380 · API e2e 251 (14 suites) · web 139 — all passing; `npm run lint` clean; API and web build

### 2.4 Autopilot for Bangladesh + landing ✅ (2026-12-07)
- [x] Job sources: bdjobs (public job search, with CV-by-email ads), LinkedIn / Facebook / X hiring posts via public web search (no login, no scraping of those sites), email job alerts from your own mailbox (IMAP)
- [x] Email connection (Gmail / Outlook app password), verified on save, write-only and sealed; approved applications to email ads go out from your own mailbox with the CV attached
- [x] Auto-tailor: for jobs up to 30 points under the min score, the agent saves a tailored CV version (reordered/reworded only, fact-guarded) and uses it; each draft still waits for approval
- [x] Discover: "How autopilot works" guide with live status for each step and a "Start autopilot" preset (daily, drafts, tailoring, approval, apply after approval); "Apply by email" badges
- [x] bKash Pro payment (Send Money to `BKASH_NUMBER`, price `PRO_PRICE_BDT`): owner submits payer number + TrxID; super admin verifies in /admin/billing; a TrxID works once
- [x] Public landing page at `/` (signed-in users go to the dashboard); public `GET /api/public/pricing`
- [x] Admin console: bKash revenue, payments to verify, applications, agent runs, jobs found by source
- [x] Tests: API unit 394 · API e2e 256 · web 146 — all passing; typecheck clean; web builds; landing checked at 390px (no overflow)

### Known limitations
- Glassdoor has no public API → manual apply. LinkedIn / Facebook / X posts are found via web search; you apply on those sites by hand unless the post gives an email
- Auto-apply: forms on live Greenhouse, Lever, Ashby and Workable jobs were opened and planned (dry run, nothing typed or sent) and the Submit button was found on all four. Full end-to-end runs (UI approval → agent fills and submits → DONE) pass against the local ATS sandbox for all four sites, including the daily-limit, unanswered-question and CAPTCHA stops; a submission to a real employer has not been run
- Fine-tuning has not been run yet: it needs at least 50 opted-in examples
- Upwork / Fiverr page selectors are not yet verified against the real sites; expect fixes after the first real run
- Scanned (image-only) PDFs can't be imported — no OCR
- `gmail.readonly` is a restricted scope: fine for test users, needs Google verification for a public launch
- Facebook posting needs a Page and app review for `pages_manage_posts` outside development mode
