# CareerOS

AI career agent SaaS. Auth, multi-tenant workspaces, RBAC, CV builder, job applications, content studio, job discovery, an approval-gated agent with auto-apply, Upwork/Fiverr automation, bring-your-own AI models, OAuth connectors and Stripe billing. Progress is tracked in [TASKS.md](TASKS.md).

```
apps/api         NestJS 11 + Prisma 6 (PostgreSQL) + BullMQ (Redis)   → :4000/api
apps/web         Next.js 15 + Tailwind 4 + shadcn/ui-style components  → :3000
packages/shared  RBAC rules and shared types
```

## Requirements
Node 20 or newer, npm 10 or newer, and Docker.

## Setup
```bash
cp .env.example .env          # then set JWT secrets (openssl rand -hex 32) and SUPERADMIN_*
npm install
npm run infra:up              # postgres :5433, redis :6380, mailpit :1025 (inbox UI http://localhost:8025)
npm run build:shared
npm run db:deploy             # apply migrations
npm run db:seed               # create the super admin from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD
```

## Develop
```bash
npm run dev:api               # http://localhost:4000/api
npm run dev:web               # http://localhost:3000
```

## Test
```bash
npm test                      # shared + api unit + api e2e (uses careeros_test DB) + web
npm run lint                  # typecheck all workspaces
```

## Full stack in Docker
```bash
docker compose --profile full up --build
```
The API container applies migrations on start. To seed, run `npm run db:seed` from the host.

## Optional configuration
- `ANTHROPIC_API_KEY`: Claude for Pro workspaces (CV tailoring, "Write with AI", cover letters, posts, proposals).
- `FREE_AI_MODEL` / `FREE_AI_BASE_URL` / `FREE_AI_API_KEY`: a free model for every plan, through any OpenAI-compatible endpoint. Default is local Ollama: `brew install ollama && brew services start ollama && ollama pull qwen2.5:3b`. Free plans only ever use this one; Pro falls back to it without a Claude key. Without either, every feature uses its offline rules. The CV fact guard checks every AI answer, whichever model wrote it.
- **Workspace AI models**: on the workspace's **AI models** page, a workspace can connect its own ChatGPT, Claude, Gemini, DeepSeek, Qwen (Ollama) or any OpenAI-compatible model. These are tried first, in the order you set.
- `APPLY_HEADLESS` / `MARKET_HEADLESS`: hide the Chrome window used for auto-apply and Upwork/Fiverr (visible by default). Both need Google Chrome installed.
- **Learning and web search**: on the **AI models** page each workspace can learn from its approved work (on by default, stays in the workspace) and search the web while drafting (off by default). Web search needs a free local SearXNG (`docker compose --profile search up -d searxng`, then `WEB_SEARCH_URL=http://localhost:8888`) or `BRAVE_SEARCH_API_KEY`.
- **Training the free model**: workspaces that opt in to "Help improve the shared model" store redacted copies. A super admin downloads them from `/api/admin/ai-training/export.jsonl` and runs `apps/api/scripts/train/train.sh <file.jsonl>` (Apple Silicon, needs ≥50 examples; see `apps/api/scripts/train/README.md`). It creates the Ollama model `careeros-qwen`; set `FREE_AI_MODEL=careeros-qwen` to use it.
- Testing auto-apply without reaching a real employer: run `node apps/api/scripts/ats-sandbox.mjs` (local Greenhouse/Lever/Ashby/Workable-shaped forms on :4600) and start the API with `APPLY_SANDBOX_URL=http://localhost:4600`. Job URLs on those hosts open in the sandbox and every other request is blocked; received submissions are at http://localhost:4600/submissions. A job path containing `question` adds a salary question, `captcha` shows a bot check. Ignored when `NODE_ENV=production`.
- **Autopilot (Discover → Start autopilot)**: bdjobs needs nothing; LinkedIn / Facebook / X hiring posts need web search (`WEB_SEARCH_URL` or `BRAVE_SEARCH_API_KEY`). To apply to email ads and read job-alert emails, connect your email on **Profiles** with a Gmail/Outlook app password.
- `BKASH_NUMBER` / `PRO_PRICE_BDT` (default 499): bKash Send Money upgrade shown on the landing page and billing; a super admin verifies TrxIDs in /admin/billing.
- `CONTENT_MIN_DELAY_MS` (default 60000): minimum lead time for scheduling a post.
- `SMTP_URL` / `MAIL_FROM` / `APP_URL`: real email delivery in production.

## Integrations (all optional; restart the API after setting them)
**Google (Gmail job alerts)**: Google Cloud console → enable the Gmail API → OAuth consent screen with scopes `openid`, `email`, `gmail.readonly` and add yourself as a test user → create a *Web application* OAuth client with redirect URI `${APP_URL}/api/oauth/google/callback`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

**LinkedIn (sign-in + posting)**: LinkedIn developer portal → create an app → add products *Sign In with LinkedIn using OpenID Connect* and *Share on LinkedIn* → redirect URL `${APP_URL}/api/oauth/linkedin/callback`. Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.

**X (posting)**: developer.x.com → app with OAuth 2.0, type *Web App*, scopes `tweet.write tweet.read users.read offline.access`, callback `${APP_URL}/api/oauth/x/callback`. Set `X_CLIENT_ID` and `X_CLIENT_SECRET`.

**Facebook (Page posting)**: developers.facebook.com → app with *Facebook Login*, redirect `${APP_URL}/api/oauth/facebook/callback`, permissions `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`. Set `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET`.

**Stripe (Pro payments)**: create a product with a recurring price and copy its `price_…` id; save a Customer Portal configuration; add a webhook endpoint `${APP_URL}/api/billing/stripe/webhook` for `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.payment_failed`. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO` (all three or none). Local testing: `stripe listen --forward-to localhost:4000/api/billing/stripe/webhook` (use its `whsec_…`) and card `4242 4242 4242 4242`.

## Security notes
- `.env` holds secrets. Never commit it.
- Auth uses httpOnly cookies. The browser only talks to the web origin, and `/api` is proxied to the API.
- Set `COOKIE_SECURE=true` when serving over HTTPS.
