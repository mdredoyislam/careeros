import { Global, Module } from '@nestjs/common';
import { EMAIL_ALERTS_SOURCE } from '../discovery/sources/types';
import { ImapSmtpTransport, MAIL_TRANSPORT, MailboxService } from './mailbox.service';

// Global: discovery reads alerts through it, connections verify logins with it, apply sends email applications with it.
@Global()
@Module({
  providers: [MailboxService, { provide: MAIL_TRANSPORT, useClass: ImapSmtpTransport }, { provide: EMAIL_ALERTS_SOURCE, useExisting: MailboxService }],
  exports: [MailboxService, EMAIL_ALERTS_SOURCE, MAIL_TRANSPORT],
})
export class MailboxModule {}
