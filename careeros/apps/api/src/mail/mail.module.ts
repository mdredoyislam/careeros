import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Global, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../config/env';
import type { Rendered } from './templates';

export const MAIL_QUEUE = 'mail';

export interface MailJob extends Rendered { to: string }

/** a***@example.org — enough to debug delivery without writing addresses to logs. */
export const maskEmail = (e: string) => e.replace(/^(.)[^@]*/, '$1***');

/** Sends are queued so a slow or down SMTP server never blocks a request, and failures retry with backoff. */
@Injectable()
export class MailService {
  constructor(@InjectQueue(MAIL_QUEUE) private queue: Queue<MailJob>) {}

  send(to: string, mail: Rendered) {
    return this.queue.add('send', { to, ...mail }, {
      attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 200, removeOnFail: 1000,
    });
  }

  counts() {
    return this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  }
}

@Processor(MAIL_QUEUE)
export class MailProcessor extends WorkerHost implements OnModuleDestroy {
  private log = new Logger('Mail');
  private transport: Transporter;
  private from: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.transport = createTransport(config.get('SMTP_URL', { infer: true }));
    this.from = config.get('MAIL_FROM', { infer: true });
  }

  async process(job: Job<MailJob>) {
    const { to, subject, html, text } = job.data;
    const info = await this.transport.sendMail({ from: this.from, to, subject, html, text });
    this.log.log(`sent "${subject}" to ${maskEmail(to)} (${info.messageId})`);
    return { messageId: info.messageId };
  }

  onModuleDestroy() {
    this.transport.close();
  }
}

@Global()
@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailService, MailProcessor],
  exports: [MailService],
})
export class MailModule {}
