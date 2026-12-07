// A mailbox connected with an app password. Read: job-alert emails from known senders (last 14 days, at most 30), via
// IMAP. Send: an approved application to the address the job ad gives, via SMTP from the user's own account. The app
// password is sealed in the Connection row (like every other secret) and only opened here, for one connection at a time.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { createTransport } from 'nodemailer';
import type { Env } from '../config/env';
import { openSecret } from '../connections/platforms';
import { parseAlert } from '../discovery/sources/gmail-alerts';
import type { RawLead, SearchQuery, SourceAdapter, SourceContext } from '../discovery/sources/types';
import { PrismaService } from '../prisma/prisma.service';
import { ALERT_FROM, serversFor, type MailServers } from './servers';

const MAX = 30;
const TIMEOUT_MS = 20_000;

/** User-facing mailbox problem; DiscoveryService shows its message as is. */
export class MailboxError extends Error {
  name = 'MailboxError';
}

export interface MailboxCreds { address: string; password: string; servers: MailServers }

/** The network part, swapped for a fake in tests. */
export interface MailTransport {
  verify(c: MailboxCreds): Promise<void>;
  alerts(c: MailboxCreds, since: Date): Promise<{ id: string; from: string; subject: string; text: string; date: Date | null }[]>;
  send(c: MailboxCreds, m: { to: string; subject: string; text: string; attachment: { filename: string; content: Buffer } }): Promise<string>;
}
export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

const authFailed = (e: unknown) => /auth|credential|login|invalid|password|535|534/i.test(`${(e as { responseText?: string }).responseText ?? ''} ${(e as Error).message ?? ''}`);

@Injectable()
export class ImapSmtpTransport implements MailTransport {
  private readonly log = new Logger('Mailbox');
  private imap(c: MailboxCreds) {
    const client = new ImapFlow({ host: c.servers.imap.host, port: c.servers.imap.port, secure: true, auth: { user: c.address, pass: c.password }, logger: false, socketTimeout: TIMEOUT_MS, connectionTimeout: TIMEOUT_MS });
    // ImapFlow emits socket timeouts as 'error'; without a listener Node treats that as uncaught and the whole API exits.
    // The pending call rejects on its own, so the error only needs logging here.
    client.on('error', (e: Error & { code?: string }) => this.log.warn(`IMAP ${c.servers.imap.host}: ${e.code ?? e.message}`));
    return client;
  }

  async verify(c: MailboxCreds) {
    const client = this.imap(c);
    await client.connect();
    await client.logout().catch(() => undefined);
  }

  async alerts(c: MailboxCreds, since: Date) {
    const client = this.imap(c);
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = new Set<number>();
      for (const from of ALERT_FROM) for (const u of (await client.search({ since, from }, { uid: true })) || []) uids.add(u);
      const pick = [...uids].sort((a, b) => b - a).slice(0, MAX);
      const out: Awaited<ReturnType<MailTransport['alerts']>> = [];
      if (!pick.length) return out;
      for await (const m of client.fetch(pick, { uid: true, source: { maxLength: 512 * 1024 }, internalDate: true }, { uid: true })) {
        if (!m.source) continue;
        const p = await simpleParser(m.source);
        out.push({
          id: `${c.address}:${m.uid}`, from: p.from?.text ?? '', subject: p.subject ?? '',
          text: p.text || (typeof p.html === 'string' ? p.html : ''), date: p.date ?? (m.internalDate ? new Date(m.internalDate) : null),
        });
      }
      return out;
    } finally {
      lock.release();
      await client.logout().catch(() => undefined);
    }
  }

  async send(c: MailboxCreds, m: Parameters<MailTransport['send']>[1]) {
    const t = createTransport({ host: c.servers.smtp.host, port: c.servers.smtp.port, secure: c.servers.smtp.secure, auth: { user: c.address, pass: c.password }, connectionTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS });
    const info = await t.sendMail({ from: c.address, to: m.to, subject: m.subject, text: m.text, attachments: [{ filename: m.attachment.filename, content: m.attachment.content, contentType: 'application/pdf' }] });
    return String(info.messageId ?? '');
  }
}

@Injectable()
export class MailboxService implements SourceAdapter {
  readonly source = 'EMAIL_ALERTS' as const;
  private log = new Logger('Mailbox');
  constructor(private prisma: PrismaService, private config: ConfigService<Env, true>, @Inject(MAIL_TRANSPORT) private transport: MailTransport) {}

  /** The mailbox's address, servers and opened app password. Read through the workspace, so an id from another tenant fails. */
  async creds(workspaceId: string, connectionId: string): Promise<MailboxCreds> {
    const c = await this.prisma.connection.findFirst({ where: { id: connectionId, workspaceId, platform: 'EMAIL' } });
    if (!c?.username || !c.secretEnc) throw new MailboxError('Connect your email (address and app password) on the Profiles page');
    if (c.status === 'DISABLED') throw new MailboxError('Your email connection is turned off');
    const s = serversFor(c.username);
    if (!s) throw new MailboxError('Only Gmail, Outlook, Yahoo, iCloud and Zoho addresses are supported for now');
    return { address: c.username, password: openSecret(c.id, c.secretEnc, this.config.get('ENCRYPTION_KEY', { infer: true })), servers: s.servers };
  }

  /** Logs in once. Returns a human reason on failure; never the password or the server's raw text. */
  async verify(workspaceId: string, connectionId: string): Promise<string[]> {
    try {
      await this.transport.verify(await this.creds(workspaceId, connectionId));
      return [];
    } catch (e) {
      if (e instanceof MailboxError) return [e.message];
      this.log.warn(`mailbox check failed: ${(e as Error).message?.slice(0, 200)}`);
      return [authFailed(e) ? 'The email provider refused the login. Use an app password, not your normal password.' : 'Could not reach the email provider. Try again in a minute.'];
    }
  }

  /** Discovery source EMAIL_ALERTS. */
  async fetch(_q: SearchQuery, ctx: SourceContext): Promise<RawLead[]> {
    if (!ctx.mailboxId) throw new MailboxError('Connect your email on the Profiles page to scan job alerts');
    const c = await this.creds(ctx.workspaceId, ctx.mailboxId);
    let msgs: Awaited<ReturnType<MailTransport['alerts']>>;
    try {
      msgs = await this.transport.alerts(c, new Date(Date.now() - 14 * 86_400_000));
    } catch (e) {
      throw new MailboxError(authFailed(e) ? 'The email provider refused the login. Reconnect with a new app password.' : 'Could not read your mailbox right now');
    }
    return msgs.map((m) => parseAlert(m, 'EMAIL_ALERTS')).filter((x): x is RawLead => !!x);
  }

  /** Sends one approved application from the user's own mailbox. Returns the provider's message id. */
  async sendApplication(workspaceId: string, connectionId: string, m: Parameters<MailTransport['send']>[1]) {
    const c = await this.creds(workspaceId, connectionId);
    return this.transport.send(c, m);
  }

  /** The workspace's connected mailbox, newest first. */
  async connected(workspaceId: string) {
    return this.prisma.connection.findFirst({ where: { workspaceId, platform: 'EMAIL', status: 'CONNECTED' }, orderBy: { updatedAt: 'desc' }, select: { id: true, username: true } });
  }
}
