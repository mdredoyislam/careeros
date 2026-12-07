import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { join } from 'node:path';
import { AdminModule } from './admin/admin.module';
import { AgentModule } from './agent/agent.module';
import { AiProvidersModule } from './ai/ai-providers';
import { AiModule } from './ai/ai.service';
import { AiLearningModule } from './ai/learning';
import { ApplyModule } from './apply/apply.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { ConnectionsModule } from './connections/connections.module';
import { ContentModule } from './content/content.module';
import { CvModule } from './cv/cv.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { JobsModule } from './jobs/jobs.module';
import { AuditModule } from './common/audit.service';
import { CsrfMiddleware } from './common/csrf.middleware';
import { validateEnv } from './config/env';
import { HealthModule } from './health/health.module';
import { MailModule } from './mail/mail.module';
import { MailboxModule } from './mailbox/mailbox.module';
import { MarketplaceModule } from './marketplace/marketplace.module';
import { OAuthModule } from './oauth/oauth.module';
import { QueueModule } from './queue/queue.module';
import { PrismaModule } from './prisma/prisma.service';
import { WorkspacesController } from './workspaces/workspaces.controller';
import { WorkspacesService } from './workspaces/workspaces.service';

@Module({
  imports: [
    // Monorepo root .env is the single config file; real env vars always win.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: [join(__dirname, '../../../.env'), '.env'], validate: validateEnv }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN || 300) }]),
    PrismaModule,
    AuditModule,
    QueueModule,
    MailModule,
    MailboxModule,
    AiModule,
    AiProvidersModule,
    AiLearningModule,
    OAuthModule,
    AuthModule,
    AdminModule,
    HealthModule,
    CvModule,
    JobsModule,
    ContentModule,
    ConnectionsModule,
    BillingModule,
    DiscoveryModule,
    AgentModule,
    ApplyModule,
    MarketplaceModule,
  ],
  controllers: [WorkspacesController],
  providers: [WorkspacesService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(CsrfMiddleware).forRoutes('{*path}');
  }
}
