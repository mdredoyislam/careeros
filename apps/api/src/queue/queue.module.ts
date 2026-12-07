import { InjectQueue, Processor, WorkerHost, BullModule } from '@nestjs/bullmq';
import { Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import type { Env } from '../config/env';

// Phase 1 queue foundation. Phase 2+ agents (job search, CV tailoring, post drafting) add processors here.
export const SYSTEM_QUEUE = 'system';

export interface PingJob { requestedBy: string; at: string }

@Processor(SYSTEM_QUEUE)
export class SystemProcessor extends WorkerHost {
  private log = new Logger('SystemQueue');
  async process(job: Job<PingJob>) {
    if (job.name === 'ping') return { pong: true, latencyMs: Date.now() - new Date(job.data.at).getTime() };
    this.log.warn(`unknown job ${job.name}`);
    return null;
  }
}

@Injectable()
export class QueueService {
  constructor(@InjectQueue(SYSTEM_QUEUE) private system: Queue) {}

  async counts() {
    return this.system.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  }

  enqueuePing(requestedBy: string) {
    return this.system.add('ping', { requestedBy, at: new Date().toISOString() } satisfies PingJob, {
      removeOnComplete: 100, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 1000 },
    });
  }
}

export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname, port: Number(u.port || 6379), username: u.username || undefined, password: u.password || undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0, tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (c: ConfigService<Env, true>) => ({ connection: redisConnection(c.get('REDIS_URL', { infer: true })), prefix: 'careeros' }),
    }),
    BullModule.registerQueue({ name: SYSTEM_QUEUE }),
  ],
  providers: [SystemProcessor, QueueService],
  exports: [QueueService],
})
export class QueueModule {}
