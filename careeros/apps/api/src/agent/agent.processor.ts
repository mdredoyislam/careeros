import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { AgentService } from './agent.service';
import { AGENT_QUEUE, type AgentJob } from './steps';

// Two runs at once: discovery is mostly network wait, but each draft can spend AI tokens.
@Processor(AGENT_QUEUE, { concurrency: 2 })
export class AgentProcessor extends WorkerHost {
  private log = new Logger('AgentQueue');
  constructor(private agent: AgentService) {
    super();
  }

  async process(job: Job<AgentJob>) {
    if (job.name === 'tick') return { enqueued: (await this.agent.tick()).length };
    if (job.name !== 'run') {
      this.log.warn(`unknown job ${job.name}`);
      return null;
    }
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    return { status: await this.agent.execute(job.data.runId, lastAttempt) };
  }
}
