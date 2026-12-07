import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ApplyService } from './apply.service';
import { APPLY_QUEUE, type ApplyJob } from './rules';

// One browser at a time across the whole API: job sites see a single, human-paced applicant.
@Processor(APPLY_QUEUE, { concurrency: 1 })
export class ApplyProcessor extends WorkerHost {
  private log = new Logger('ApplyQueue');
  constructor(private apply: ApplyService) {
    super();
  }

  async process(job: Job<ApplyJob>) {
    if (job.name !== 'submit') {
      this.log.warn(`unknown job ${job.name}`);
      return null;
    }
    return { state: await this.apply.process(job.data) };
  }
}
