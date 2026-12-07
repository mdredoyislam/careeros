import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { LeadsController, SavedSearchesController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import { DiscoveryHttp } from './http';
import { SocialSearchAdapter, type SocialSource } from './sources/social';
import { SOCIAL_SEARCH } from './sources/types';

// AuditService and PrismaService are global. The Gmail adapter (GMAIL_ALERTS_SOURCE) is optional: when the OAuth
// module provides it globally, DiscoveryService picks it up; otherwise GMAIL_ALERTS reports "connect Google".
@Module({
  imports: [JobsModule],
  controllers: [SavedSearchesController, LeadsController],
  providers: [DiscoveryService, DiscoveryHttp, { provide: SOCIAL_SEARCH, useValue: (s: SocialSource) => new SocialSearchAdapter(s) }],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
