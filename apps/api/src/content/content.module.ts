import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ContentController } from './content.controller';
import { ContentProcessor } from './content.processor';
import { CONTENT_QUEUE, ContentService } from './content.service';
import { FacebookPublisher, fetchHttp, LinkedInPublisher, PUBLISHER, PUBLISHER_HTTP, PublisherDispatcher, XPublisher } from './publisher';

@Module({
  imports: [BullModule.registerQueue({ name: CONTENT_QUEUE })],
  controllers: [ContentController],
  providers: [
    ContentService, ContentProcessor,
    // OAUTH_TOKENS is global (OAuthModule). Tests override PUBLISHER_HTTP to fake LinkedIn, X and Facebook.
    { provide: PUBLISHER_HTTP, useValue: fetchHttp },
    LinkedInPublisher, XPublisher, FacebookPublisher,
    { provide: PUBLISHER, useClass: PublisherDispatcher },
  ],
  exports: [ContentService],
})
export class ContentModule {}
