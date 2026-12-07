import { Module } from '@nestjs/common';
import { ApplicationsController, JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

// AiService, AuditService, MailService and PrismaService are global.
@Module({ controllers: [JobsController, ApplicationsController], providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
