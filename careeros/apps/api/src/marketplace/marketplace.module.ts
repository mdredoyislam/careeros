import { BullModule, Processor, WorkerHost } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { Job } from 'bullmq';
import { BROWSER_DRIVER } from './driver';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceService, type MarketJob } from './marketplace.service';
import { PlaywrightDriver } from './playwright.driver';
import { MARKET_QUEUE } from './rules';
import { MarketHttp, VerificationService } from './verification.service';

// One browser at a time for the whole worker, which is stricter than one per connection: never two windows on one
// account, and never hammering the sites. Jobs are added with attempts: 1, so nothing is ever retried automatically.
@Processor(MARKET_QUEUE, { concurrency: 1, lockDuration: 15 * 60_000 })
export class MarketProcessor extends WorkerHost {
  constructor(private m: MarketplaceService) {
    super();
  }

  process(job: Job<MarketJob>) {
    return this.m.process(job);
  }
}

// AuditService, MailService, AiService, PrismaService and OAUTH_TOKENS are global.
@Module({
  imports: [BullModule.registerQueue({ name: MARKET_QUEUE })],
  controllers: [MarketplaceController],
  providers: [MarketplaceService, MarketProcessor, MarketHttp, VerificationService, { provide: BROWSER_DRIVER, useClass: PlaywrightDriver }],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
