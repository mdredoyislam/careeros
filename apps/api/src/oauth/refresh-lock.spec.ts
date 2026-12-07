import { RedisRefreshLock, RELEASE_LUA, type LockRedis } from './refresh-lock';

/** In-memory Redis with SET NX PX and the compare-and-delete script. */
function fakeRedis(now = () => Date.now()) {
  const store = new Map<string, { v: string; until: number }>();
  const live = (k: string) => { const e = store.get(k); if (e && e.until <= now()) store.delete(k); return store.get(k); };
  const redis: LockRedis & { store: typeof store } = {
    store,
    async set(k, v, _px, ttl) { if (live(k)) return null; store.set(k, { v, until: now() + ttl }); return 'OK'; },
    async eval(script, _n, k, token) {
      expect(script).toBe(RELEASE_LUA);
      if (live(k)?.v === token) { store.delete(k); return 1; }
      return 0;
    },
  };
  return redis;
}

describe('RedisRefreshLock', () => {
  it('is exclusive until released, with a random owner token', async () => {
    const lock = new RedisRefreshLock(fakeRedis());
    const a = await lock.acquire('c1', 1000);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await lock.acquire('c1', 1000)).toBeNull();
    expect(await lock.acquire('c2', 1000)).not.toBeNull(); // per connection
    await lock.release('c1', a!);
    expect(await lock.acquire('c1', 1000)).not.toBeNull();
  });

  it('release never deletes a lock someone else took after ours expired', async () => {
    let t = 0;
    const redis = fakeRedis(() => t);
    const lock = new RedisRefreshLock(redis, 'p:');
    const mine = await lock.acquire('c1', 100);
    t = 150; // expired
    const theirs = await lock.acquire('c1', 100);
    expect(theirs).not.toBeNull();
    await lock.release('c1', mine!);
    expect(redis.store.get('p:c1')?.v).toBe(theirs);
  });

  it('uses SET NX PX with the prefix', async () => {
    const redis = { set: jest.fn(async () => 'OK' as const), eval: jest.fn() };
    await new RedisRefreshLock(redis).acquire('c9', 15_000);
    expect(redis.set).toHaveBeenCalledWith('careeros:lock:oauth-refresh:c9', expect.any(String), 'PX', 15_000, 'NX');
  });
});
