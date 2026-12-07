import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import type { Env } from '../config/env';
import { redisConnection } from '../queue/queue.module';

export const REFRESH_LOCK = Symbol('REFRESH_LOCK');

/** Cross-process mutex so only one API/worker instance refreshes a given connection's token at a time. */
export interface RefreshLock {
  /** Resolves an owner token when acquired, null when someone else holds it. */
  acquire(key: string, ttlMs: number): Promise<string | null>;
  /** Releases only if `token` still owns the key (a lock that expired and was re-taken is left alone). */
  release(key: string, token: string): Promise<void>;
}

/** Compare-and-delete: never removes a lock another process acquired after ours expired. */
export const RELEASE_LUA = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** The subset of ioredis this lock uses, so specs can pass a fake. */
export interface LockRedis {
  set(key: string, value: string, px: 'PX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  eval(script: string, numKeys: number, ...args: string[]): Promise<unknown>;
}

export class RedisRefreshLock implements RefreshLock {
  constructor(private redis: LockRedis, private prefix = 'careeros:lock:oauth-refresh:') {}

  async acquire(key: string, ttlMs: number) {
    const token = randomBytes(16).toString('hex');
    return (await this.redis.set(this.prefix + key, token, 'PX', ttlMs, 'NX')) === 'OK' ? token : null;
  }

  async release(key: string, token: string) {
    await this.redis.eval(RELEASE_LUA, 1, this.prefix + key, token);
  }
}

/** Nest provider: same REDIS_URL as BullMQ, its own connection, opened on first use. */
@Injectable()
export class RedisRefreshLockProvider extends RedisRefreshLock implements OnModuleDestroy {
  private log = new Logger('RefreshLock');
  private client: Redis;

  constructor(@Inject(ConfigService) config: ConfigService<Env, true>) {
    // BullMQ wants maxRetriesPerRequest null (block forever); a lock must fail fast instead.
    const client = new Redis({ ...redisConnection(config.get('REDIS_URL', { infer: true })), maxRetriesPerRequest: 1, lazyConnect: true, connectTimeout: 3_000 });
    super(client as unknown as LockRedis);
    this.client = client;
    this.client.on('error', (e: Error) => this.log.warn(`redis: ${e.name}`));
  }

  async onModuleDestroy() {
    if (this.client.status !== 'wait' && this.client.status !== 'end') await this.client.quit().catch(() => this.client.disconnect());
  }
}
