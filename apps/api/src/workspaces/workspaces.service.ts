import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { canManageRole, type Role } from '@careeros/shared';
import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import { MailService } from '../mail/mail.module';
import { invitation } from '../mail/templates';
import { PrismaService } from '../prisma/prisma.service';
import { sha256 } from '../auth/tokens.service';
import { uniqueSlug } from './slug';

const INVITE_TTL_MS = 7 * 86_400_000;
const userBrief = { select: { id: true, name: true, email: true } } as const;

@Injectable()
export class WorkspacesService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private mail: MailService,
    private config: ConfigService<Env, true>,
  ) {}

  async create(userId: string, name: string) {
    const ws = await this.prisma.workspace.create({
      data: { name, slug: await uniqueSlug(this.prisma, name), memberships: { create: { userId, role: 'OWNER' } } },
    });
    await this.audit.record({ action: 'workspace.created', actorId: userId, workspaceId: ws.id, target: ws.name });
    return { ...ws, role: 'OWNER' as Role };
  }

  async get(workspaceId: string, role: Role) {
    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    return { ...ws, role };
  }

  async update(actorId: string, workspaceId: string, name?: string) {
    const ws = await this.prisma.workspace.update({ where: { id: workspaceId }, data: { name } });
    await this.audit.record({ action: 'workspace.updated', actorId, workspaceId, metadata: { name } });
    return ws;
  }

  async remove(actorId: string, workspaceId: string) {
    const owned = await this.prisma.membership.count({ where: { userId: actorId, role: 'OWNER' } });
    if (owned <= 1) throw new BadRequestException('You cannot delete your only workspace');
    await this.prisma.workspace.delete({ where: { id: workspaceId } });
    await this.audit.record({ action: 'workspace.deleted', actorId, target: workspaceId });
  }

  async overview(workspaceId: string) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [members, pendingInvites, events7d, recent] = await Promise.all([
      this.prisma.membership.count({ where: { workspaceId } }),
      this.prisma.invitation.count({ where: { workspaceId, acceptedAt: null, expiresAt: { gt: new Date() } } }),
      this.prisma.auditLog.count({ where: { workspaceId, createdAt: { gte: since } } }),
      this.prisma.auditLog.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 6, include: { actor: userBrief } }),
    ]);
    return { members, pendingInvites, events7d, recent };
  }

  members(workspaceId: string) {
    return this.prisma.membership.findMany({
      where: { workspaceId }, orderBy: { createdAt: 'asc' },
      select: { id: true, role: true, createdAt: true, user: userBrief },
    }).then((rows) => rows.map(({ createdAt, ...r }) => ({ ...r, joinedAt: createdAt })));
  }

  private async target(workspaceId: string, memberId: string) {
    const m = await this.prisma.membership.findFirst({ where: { id: memberId, workspaceId } });
    if (!m) throw new NotFoundException('Member not found');
    return m;
  }

  private async assertNotLastOwner(workspaceId: string, m: { role: Role }) {
    if (m.role !== 'OWNER') return;
    const owners = await this.prisma.membership.count({ where: { workspaceId, role: 'OWNER' } });
    if (owners <= 1) throw new BadRequestException('A workspace must keep at least one owner');
  }

  async updateRole(actor: { id: string; role: Role }, workspaceId: string, memberId: string, role: Role) {
    const m = await this.target(workspaceId, memberId);
    if (!canManageRole(actor.role, m.role, role)) throw new ForbiddenException('You cannot assign this role');
    if (role !== 'OWNER') await this.assertNotLastOwner(workspaceId, m);
    const updated = await this.prisma.membership.update({ where: { id: m.id }, data: { role } });
    await this.audit.record({ action: 'member.role_changed', actorId: actor.id, workspaceId, target: m.userId, metadata: { from: m.role, to: role } });
    return updated;
  }

  async removeMember(actor: { id: string; role: Role }, workspaceId: string, memberId: string) {
    const m = await this.target(workspaceId, memberId);
    const self = m.userId === actor.id; // anyone may leave; removing others needs rank
    if (!self && !canManageRole(actor.role, m.role)) throw new ForbiddenException('You cannot remove this member');
    await this.assertNotLastOwner(workspaceId, m);
    await this.prisma.membership.delete({ where: { id: m.id } });
    await this.audit.record({ action: self ? 'member.left' : 'member.removed', actorId: actor.id, workspaceId, target: m.userId });
  }

  async invite(actor: { id: string; role: Role }, workspaceId: string, email: string, role: Role) {
    if (!canManageRole(actor.role, 'VIEWER', role)) throw new ForbiddenException('You cannot invite with this role');
    const existing = await this.prisma.membership.findFirst({ where: { workspaceId, user: { email } } });
    if (existing) throw new ConflictException('This person is already a member');
    const token = randomBytes(24).toString('base64url');
    const inv = await this.prisma.invitation.create({
      data: { workspaceId, email, role, tokenHash: sha256(token), invitedById: actor.id, expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
      include: { workspace: true, invitedBy: true },
    });
    const acceptPath = `/invite/${token}`;
    await this.mail.send(email, invitation({
      inviter: inv.invitedBy.name, workspace: inv.workspace.name, role, url: `${this.config.get('APP_URL', { infer: true })}${acceptPath}`,
    }));
    await this.audit.record({ action: 'member.invited', actorId: actor.id, workspaceId, target: email, metadata: { role } });
    // The link is emailed and also returned once so the inviter can share it directly. Only its hash is stored.
    return { id: inv.id, email, role, expiresAt: inv.expiresAt, token, acceptPath, emailed: true };
  }

  invitations(workspaceId: string) {
    return this.prisma.invitation.findMany({
      where: { workspaceId, acceptedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true, invitedBy: userBrief },
    });
  }

  async revokeInvite(actorId: string, workspaceId: string, inviteId: string) {
    const { count } = await this.prisma.invitation.deleteMany({ where: { id: inviteId, workspaceId, acceptedAt: null } });
    if (!count) throw new NotFoundException('Invitation not found');
    await this.audit.record({ action: 'member.invite_revoked', actorId, workspaceId, target: inviteId });
  }

  async accept(user: { id: string; email: string }, token: string) {
    const inv = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { workspace: true } });
    if (!inv || inv.acceptedAt || inv.expiresAt < new Date()) throw new NotFoundException('This invitation is invalid or has expired');
    if (inv.email !== user.email) throw new ForbiddenException(`This invitation was sent to ${inv.email}`);
    await this.prisma.$transaction([
      this.prisma.membership.upsert({
        where: { userId_workspaceId: { userId: user.id, workspaceId: inv.workspaceId } },
        create: { userId: user.id, workspaceId: inv.workspaceId, role: inv.role }, update: {},
      }),
      this.prisma.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
    ]);
    await this.audit.record({ action: 'member.joined', actorId: user.id, workspaceId: inv.workspaceId, metadata: { role: inv.role } });
    return { workspaceId: inv.workspaceId, name: inv.workspace.name };
  }

  async auditLog(workspaceId: string, cursor?: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { workspaceId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 51,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), include: { actor: userBrief },
    });
    return { items: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null };
  }
}
