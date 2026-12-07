import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';

const json = (status: number, body: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('sends the CSRF header and JSON body', async () => {
    const f = vi.fn().mockResolvedValue(json(200, { ok: true }));
    vi.stubGlobal('fetch', f);
    await api('/workspaces', { method: 'POST', body: { name: 'x' } });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/api/workspaces');
    expect(init.headers['X-Requested-With']).toBe('careeros');
    expect(init.credentials).toBe('include');
    expect(init.body).toBe('{"name":"x"}');
  });

  it('refreshes once on 401 and retries', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json(401, { message: 'expired' }))
      .mockResolvedValueOnce(json(200, { ok: true }))
      .mockResolvedValueOnce(json(200, { id: 1 }));
    vi.stubGlobal('fetch', f);
    await expect(api('/x/me')).resolves.toEqual({ id: 1 });
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/x/me', '/api/auth/refresh', '/api/x/me']);
  });

  it('surfaces validation messages as ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(400, { message: ['email must be an email', 'name too short'] })));
    const err = (await api('/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe('email must be an email. name too short');
  });
});
