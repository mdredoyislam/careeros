import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { ApplyController } from './apply.controller';
import { ApplyProcessor } from './apply.processor';
import { ApplyService } from './apply.service';
import { PlaywrightSubmitter } from './playwright.submitter';
import { APPLY_QUEUE } from './rules';
import { APPLY_SUBMITTER } from './submitter';

// The queue inherits the root BullMQ config (Redis from REDIS_URL, prefix "careeros") like every other queue.
// Nothing here is scheduled: jobs are only added when a person approves or presses Retry.
@Module({
  imports: [BullModule.registerQueue({ name: APPLY_QUEUE }), JobsModule],
  controllers: [ApplyController],
  providers: [ApplyService, ApplyProcessor, { provide: APPLY_SUBMITTER, useClass: PlaywrightSubmitter }],
  exports: [ApplyService],
})
export class ApplyModule {}
