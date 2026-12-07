import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { CONTENT_QUEUE, ContentService, type FireJob } from './content.service';

@Processor(CONTENT_QUEUE)
export class ContentProcessor extends WorkerHost {
  private log = new Logger('ContentQueue');
  constructor(private content: ContentService) {
    super();
  }

  async process(job: Job<FireJob>) {
    if (job.name !== 'fire') {
      this.log.warn(`unknown job ${job.name}`);
      return null;
    }
    const post = await this.content.fire({ ...job.data, jobId: job.id! });
    return { ready: !!post };
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<FireJob> | undefined, err: Error) {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.log.error(`post ${job.data.postId} failed: ${err.message}`);
    await this.content.failed({ ...job.data, jobId: job.id! }, err.message).catch((e: Error) => this.log.error(e.message));
  }
}
