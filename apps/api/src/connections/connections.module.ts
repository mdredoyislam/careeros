import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, Module,
  NotFoundException, Param, Patch, Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { withinLimit } from '@careeros/shared';
import { Prisma, type Connection } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import type { Env } from '../config/env';
import { MailboxService } from '../mailbox/mailbox.service';
import { serversFor } from '../mailbox/servers';
import { OAuthService } from '../oauth/oauth.service';
import { OAUTH_TOKENS, OAuthUnavailableError, type OAuthTokens } from '../oauth/tokens.contract';
import { PrismaService } from '../prisma/prisma.service';
import { CreateConnectionDto, RotateSecretDto, UpdateConnectionDto } from './dto';
import { checkFormat, connectionLimitError, sealSecret, statusFor, toPublic } from './platforms';

const GMAIL_OAUTH = 'Gmail does not accept passwords here. Use Sign in with Google (OAuth) instead.';
const OAUTH_ROW = 'This account uses sign-in with its provider (OAuth), not a password. Use Reconnect instead.';
const dupe = (e: unknown) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This account is already connected');
  throw e;
};

@Injectable()
export class ConnectionsService {
  constructor(
    private prisma: PrismaService, private audit: AuditService, private config: ConfigService<Env, true>,
    private oauth: OAuthService, @Inject(OAUTH_TOKENS) private tokens: OAuthTokens, private mailbox: MailboxService,
  ) {}

  /** A mailbox must be one we know the servers for; the login itself is tested by Check. */
  private assertMailbox(platform: string, username: string | null | undefined) {
    if (platform === 'EMAIL' && username && !serversFor(username)) {
      throw new BadRequestException('Only Gmail, Outlook, Yahoo, iCloud and Zoho addresses are supported for now');
    }
  }

  private get key() { return this.config.get('ENCRYPTION_KEY', { infer: true }); }
  private pub = (r: Connection) => toPublic(r, this.oauth.configuredForPlatform(r.platform));

  async list(workspaceId: string) {
    const rows = await this.prisma.connection.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' } });
    return rows.map(this.pub);
  }

  private async find(workspaceId: string, id: string) {
    const c = await this.prisma.connection.findFirst({ where: { id, workspaceId } });
    if (!c) throw new NotFoundException('Connection not found');
    return c;
  }

  async create(actorId: string, workspaceId: string, dto: CreateConnectionDto) {
    if (dto.platform === 'GMAIL' && dto.secret) throw new BadRequestException(GMAIL_OAUTH);
    this.assertMailbox(dto.platform, dto.username);
    const [ws, count] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      this.prisma.connection.count({ where: { workspaceId } }),
    ]);
    if (!withinLimit(ws.plan, 'connections', count)) throw connectionLimitError(ws.plan);
    const username = dto.username ?? null;
    const status = statusFor(dto.platform, checkFormat(dto.platform, username, !!dto.secret), !!dto.secret);
    // Two steps in one transaction: the row id is part of the encrypted payload.
    const row = await this.prisma.$transaction(async (tx) => {
      const c = await tx.connection.create({ data: { workspaceId, platform: dto.platform, label: dto.label, username, status, createdById: actorId } });
      return dto.secret ? tx.connection.update({ where: { id: c.id }, data: { secretEnc: sealSecret(c.id, dto.secret, this.key) } }) : c;
    }).catch(dupe);
    await this.audit.record({ action: 'connection.created', actorId, workspaceId, target: row.id, metadata: { platform: row.platform, label: row.label, hasSecret: !!dto.secret } });
    if (row.platform === 'EMAIL' && row.status === 'CONNECTED') return this.verifyMailbox(workspaceId, row);
    return this.pub(row);
  }

  async update(actorId: string, workspaceId: string, id: string, dto: UpdateConnectionDto) {
    const c = await this.find(workspaceId, id);
    const oauth = c.authType === 'OAUTH';
    // An OAuth row's username is the provider's verified email; only a fresh sign-in changes it.
    if (oauth && dto.username !== undefined && dto.username !== c.username) throw new BadRequestException(OAUTH_ROW);
    const username = dto.username ?? c.username;
    this.assertMailbox(c.platform, dto.username);
    const disabled = dto.disabled ?? c.status === 'DISABLED';
    const status = disabled ? 'DISABLED'
      : oauth ? (c.status === 'DISABLED' ? (c.oauthEnc ? 'CONNECTED' : 'NEEDS_ATTENTION') : c.status)
      : statusFor(c.platform, checkFormat(c.platform, username, !!c.secretEnc), !!c.secretEnc);
    const row = await this.prisma.connection.update({ where: { id }, data: { label: dto.label, username, status } }).catch(dupe);
    await this.audit.record({
      action: 'connection.updated', actorId, workspaceId, target: id,
      metadata: { platform: c.platform, fields: Object.keys(dto), status },
    });
    return this.pub(row);
  }

  async rotate(actorId: string, workspaceId: string, id: string, secret: string) {
    const c = await this.find(workspaceId, id);
    if (c.authType === 'OAUTH') throw new BadRequestException(OAUTH_ROW);
    if (c.platform === 'GMAIL') throw new BadRequestException(GMAIL_OAUTH);
    const status = c.status === 'DISABLED' ? 'DISABLED' : statusFor(c.platform, checkFormat(c.platform, c.username, true), true);
    const row = await this.prisma.connection.update({ where: { id }, data: { secretEnc: sealSecret(id, secret, this.key), status } });
    await this.audit.record({ action: 'connection.secret_rotated', actorId, workspaceId, target: id, metadata: { platform: c.platform } });
    if (row.platform === 'EMAIL' && row.status === 'CONNECTED') return this.verifyMailbox(workspaceId, row);
    return this.pub(row);
  }

  /** Right after saving an app password: one login, so a wrong password shows up now rather than on the first agent run. */
  private async verifyMailbox(workspaceId: string, row: Connection) {
    const issues = await this.mailbox.verify(workspaceId, row.id);
    const updated = await this.prisma.connection.update({ where: { id: row.id }, data: { status: issues.length ? 'NEEDS_ATTENTION' : 'CONNECTED', lastCheckedAt: new Date() } });
    return { ...this.pub(updated), issues };
  }

  /** Password rows: format check only. OAuth rows: get a valid token (refreshing if due), which proves the grant still works. */
  async check(actorId: string, workspaceId: string, id: string) {
    const c = await this.find(workspaceId, id);
    let issues = c.authType === 'OAUTH' ? await this.oauthIssues(c) : checkFormat(c.platform, c.username, !!c.secretEnc);
    // A mailbox is checked for real: one IMAP login with the saved app password.
    if (c.platform === 'EMAIL' && !issues.length && c.status !== 'DISABLED') issues = await this.mailbox.verify(workspaceId, c.id);
    const status = c.status === 'DISABLED' ? 'DISABLED'
      : c.authType === 'OAUTH' ? (issues.length ? 'NEEDS_ATTENTION' : 'CONNECTED')
      : statusFor(c.platform, issues, !!c.secretEnc);
    const row = await this.prisma.connection.update({ where: { id }, data: { status, lastCheckedAt: new Date() } });
    await this.audit.record({ action: 'connection.checked', actorId, workspaceId, target: id, metadata: { platform: c.platform, status, ok: !issues.length } });
    return { ...this.pub(row), issues };
  }

  private async oauthIssues(c: Connection): Promise<string[]> {
    if (c.status === 'NEEDS_ATTENTION' || !c.oauthEnc) return ['Sign in again to reconnect this account'];
    if (c.status === 'DISABLED') return [];
    try {
      await this.tokens.accessToken(c.workspaceId, c.id);
      return [];
    } catch (e) {
      if (e instanceof OAuthUnavailableError) return [e.message];
      throw e;
    }
  }

  async remove(actorId: string, workspaceId: string, id: string) {
    const c = await this.find(workspaceId, id);
    if (c.authType === 'OAUTH') await this.oauth.revoke(c); // best effort; never blocks the delete
    await this.prisma.connection.delete({ where: { id: c.id } }); // the ciphertext goes with the row
    await this.audit.record({ action: 'connection.deleted', actorId, workspaceId, target: id, metadata: { platform: c.platform, label: c.label } });
  }
}

@Controller('workspaces/:workspaceId/connections')
export class ConnectionsController {
  constructor(private svc: ConnectionsService) {}

  @RequirePermission('workspace.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx) { return this.svc.list(w.id); }

  @RequirePermission('connections.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateConnectionDto) { return this.svc.create(u.id, w.id, dto); }

  @RequirePermission('connections.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: UpdateConnectionDto) {
    return this.svc.update(u.id, w.id, id, dto);
  }

  @RequirePermission('connections.manage')
  @HttpCode(200)
  @Post(':id/secret')
  rotate(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: RotateSecretDto) {
    return this.svc.rotate(u.id, w.id, id, dto.secret);
  }

  @RequirePermission('connections.manage')
  @HttpCode(200)
  @Post(':id/check')
  check(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) { return this.svc.check(u.id, w.id, id); }

  @RequirePermission('connections.manage')
  @HttpCode(204)
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) { return this.svc.remove(u.id, w.id, id); }
}

@Module({ controllers: [ConnectionsController], providers: [ConnectionsService] })
export class ConnectionsModule {}
