// Validates process env once at boot so misconfiguration fails fast with a clear message.
export interface Env {
  NODE_ENV: string;
  API_PORT: number;
  WEB_ORIGIN: string[];
  DATABASE_URL: string;
  REDIS_URL: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  ACCESS_TOKEN_TTL: string;
  REFRESH_TOKEN_TTL_DAYS: number;
  COOKIE_SECURE: boolean;
  SMTP_URL: string;
  MAIL_FROM: string;
  APP_URL: string;
  ENCRYPTION_KEY: string;
  /** Optional integrations: '' means off, and the feature says so in the UI instead of failing. */
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  LINKEDIN_CLIENT_ID: string;
  LINKEDIN_CLIENT_SECRET: string;
  X_CLIENT_ID: string;
  X_CLIENT_SECRET: string;
  FACEBOOK_APP_ID: string;
  FACEBOOK_APP_SECRET: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  STRIPE_PRICE_PRO: string;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const s = (k: string, d?: string) => {
    const v = raw[k] ?? d;
    if (v === undefined || v === '') throw new Error(`Missing env var ${k}`);
    return String(v);
  };
  const o = (k: string) => String(raw[k] ?? '').trim();
  const env: Env = {
    NODE_ENV: s('NODE_ENV', 'development'),
    API_PORT: Number(s('API_PORT', '4000')),
    WEB_ORIGIN: s('WEB_ORIGIN', 'http://localhost:3000').split(',').map((o) => o.trim()),
    DATABASE_URL: s('DATABASE_URL'),
    REDIS_URL: s('REDIS_URL', 'redis://localhost:6380'),
    JWT_ACCESS_SECRET: s('JWT_ACCESS_SECRET'),
    JWT_REFRESH_SECRET: s('JWT_REFRESH_SECRET'),
    ACCESS_TOKEN_TTL: s('ACCESS_TOKEN_TTL', '15m'),
    REFRESH_TOKEN_TTL_DAYS: Number(s('REFRESH_TOKEN_TTL_DAYS', '30')),
    COOKIE_SECURE: s('COOKIE_SECURE', 'false') === 'true',
    SMTP_URL: s('SMTP_URL', 'smtp://localhost:1025'),
    MAIL_FROM: s('MAIL_FROM', 'CareerOS <no-reply@careeros.local>'),
    APP_URL: s('APP_URL', 'http://localhost:3000').replace(/\/+$/, ''),
    ENCRYPTION_KEY: s('ENCRYPTION_KEY'),
    GOOGLE_CLIENT_ID: o('GOOGLE_CLIENT_ID'),
    GOOGLE_CLIENT_SECRET: o('GOOGLE_CLIENT_SECRET'),
    LINKEDIN_CLIENT_ID: o('LINKEDIN_CLIENT_ID'),
    LINKEDIN_CLIENT_SECRET: o('LINKEDIN_CLIENT_SECRET'),
    X_CLIENT_ID: o('X_CLIENT_ID'),
    X_CLIENT_SECRET: o('X_CLIENT_SECRET'),
    FACEBOOK_APP_ID: o('FACEBOOK_APP_ID'),
    FACEBOOK_APP_SECRET: o('FACEBOOK_APP_SECRET'),
    STRIPE_SECRET_KEY: o('STRIPE_SECRET_KEY'),
    STRIPE_WEBHOOK_SECRET: o('STRIPE_WEBHOOK_SECRET'),
    STRIPE_PRICE_PRO: o('STRIPE_PRICE_PRO'),
  };
  for (const [id, secret] of [['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    ['X_CLIENT_ID', 'X_CLIENT_SECRET'], ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET']] as const) {
    if (!!env[id] !== !!env[secret]) throw new Error(`${id} and ${secret} must be set together`);
  }
  if (env.STRIPE_SECRET_KEY && (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_PRICE_PRO)) {
    throw new Error('STRIPE_SECRET_KEY needs STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_PRO');
  }
  for (const k of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    if (env[k].length < 32 || env[k].startsWith('change-me')) throw new Error(`${k} must be a random string of 32+ chars`);
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) throw new Error('JWT secrets must differ');
  if (!/^[0-9a-f]{64}$/i.test(env.ENCRYPTION_KEY)) throw new Error('ENCRYPTION_KEY must be 64 hex chars (openssl rand -hex 32)');
  for (const k of ['SMTP_URL', 'APP_URL'] as const) {
    try { new URL(env[k]); } catch { throw new Error(`${k} must be a valid URL`); }
  }
  // Services read these straight from process.env. Nest only copies the returned keys there, so a .env value for
  // one of them would be dropped unless it is passed through (they were silently ignored outside dotenv-cli runs).
  for (const k of PASSTHROUGH) {
    const v = raw[k];
    if (typeof v === 'string' && v !== '') (env as unknown as Record<string, string>)[k] = v;
  }
  return env;
}

/** Optional settings read directly from process.env elsewhere (AI, web search, agent and browser tuning). */
export const PASSTHROUGH = [
  'ANTHROPIC_API_KEY', 'FREE_AI_MODEL', 'FREE_AI_BASE_URL', 'FREE_AI_API_KEY', 'WEB_SEARCH_URL', 'BRAVE_SEARCH_API_KEY', 'BKASH_NUMBER', 'PRO_PRICE_BDT',
  'AGENT_SCHEDULER', 'CONTENT_MIN_DELAY_MS', 'DISCOVERY_MIN_INTERVAL_MS', 'RATE_LIMIT_PER_MIN', 'RATE_LIMIT_SCALE',
  'APPLY_HEADLESS', 'APPLY_SANDBOX_URL', 'APPLY_ALLOW_BROWSER', 'MARKET_HEADLESS', 'MARKET_SCREENSHOT_DIR', 'MARKET_STEP_DELAY_MS',
  'MARKET_LOGIN_TIMEOUT_MS', 'MARKET_CODE_WAIT_MS', 'MARKET_CODE_POLL_MS', 'MARKET_FIX_TIMEOUT_MS',
] as const;
