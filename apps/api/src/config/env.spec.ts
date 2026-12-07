import { validateEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'a'.repeat(64), JWT_REFRESH_SECRET: 'b'.repeat(64), ENCRYPTION_KEY: 'c'.repeat(64),
};

describe('validateEnv', () => {
  it('applies defaults', () => {
    const env = validateEnv(base);
    expect(env.API_PORT).toBe(4000);
    expect(env.WEB_ORIGIN).toEqual(['http://localhost:3000']);
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.SMTP_URL).toBe('smtp://localhost:1025');
  });
  it('normalises APP_URL and rejects malformed mail URLs', () => {
    expect(validateEnv({ ...base, APP_URL: 'https://app.example.com/' }).APP_URL).toBe('https://app.example.com');
    expect(() => validateEnv({ ...base, SMTP_URL: 'not a url' })).toThrow(/SMTP_URL/);
    expect(() => validateEnv({ ...base, ENCRYPTION_KEY: 'short' })).toThrow(/ENCRYPTION_KEY/);
  });
  it('fails fast on missing or weak secrets', () => {
    expect(() => validateEnv({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => validateEnv({ ...base, JWT_REFRESH_SECRET: 'change-me-' + 'x'.repeat(40) })).toThrow(/JWT_REFRESH_SECRET/);
    expect(() => validateEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET })).toThrow(/differ/);
  });
  it('passes optional .env settings through so services reading process.env see them', () => {
    const env = validateEnv({ ...base, FREE_AI_MODEL: 'qwen2.5:3b', WEB_SEARCH_URL: 'http://localhost:8888', FREE_AI_API_KEY: '' }) as unknown as Record<string, string>;
    expect(env.FREE_AI_MODEL).toBe('qwen2.5:3b');
    expect(env.WEB_SEARCH_URL).toBe('http://localhost:8888');
    expect('FREE_AI_API_KEY' in env).toBe(false);
  });
});
