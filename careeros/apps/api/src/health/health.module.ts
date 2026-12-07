import { Controller, Get, HttpCode, Module, Post, ServiceUnavailableException } from '@nestjs/common';
import { CurrentUser, Public, SuperAdminOnly, type AuthUser } from '../common/decorators';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { QueueModule, QueueService } from '../queue/queue.module';

@Controller()
export class HealthController {
  constructor(private prisma: PrismaService, private queue: QueueService, private mail: MailService) {}

  @Public()
  @Get('health')
  async health() {
    const [db, redis] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => 'up', () => 'down'),
      this.queue.counts().then(() => 'up', () => 'down'),
    ]);
    const body = { status: db === 'up' && redis === 'up' ? 'ok' : 'degraded', db, redis, time: new Date().toISOString() };
    if (body.status !== 'ok') throw new ServiceUnavailableException(body);
    return body;
  }

  @SuperAdminOnly()
  @Get('admin/queues')
  async queues() {
    const [system, mail] = await Promise.all([this.queue.counts(), this.mail.counts()]);
    // Top-level fields stay the system queue's counts for the existing console; mail is added alongside.
    return { ...system, mail };
  }

  @SuperAdminOnly()
  @HttpCode(202)
  @Post('admin/queues/ping')
  async ping(@CurrentUser() u: AuthUser) {
    const job = await this.queue.enqueuePing(u.id);
    return { jobId: job.id };
  }
}

@Module({ imports: [QueueModule], controllers: [HealthController] })
export class HealthModule {}
