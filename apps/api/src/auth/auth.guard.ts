import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, type Permission } from '@careeros/shared';
import type { Request } from 'express';
import { IS_PUBLIC, PERMISSION, SUPER_ADMIN } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_COOKIE, TokensService } from './tokens.service';

/**
 * Global guard, in order:
 * 1. Authenticate: every route needs a valid access token unless marked @Public().
 * 2. Super admin: @SuperAdminOnly() routes need user.isSuperAdmin.
 * 3. Tenant + RBAC: @RequirePermission() routes need a membership in :workspaceId whose role grants it.
 *    Non-members get 404, not 403, so workspace ids can't be probed.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private tokens: TokensService, private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & Record<string, unknown>>();
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const token = bearer ?? req.cookies?.[ACCESS_COOKIE];
    const payload = token ? await this.tokens.verifyAccess(token) : null;
    if (!payload) throw new UnauthorizedException('Not signed in');

    // Checking the session row makes logout, suspension and admin revocation take effect immediately.
    const session = await this.prisma.session.findUnique({ where: { id: payload.sid }, include: { user: true } });
    if (!session || session.revokedAt || session.userId !== payload.sub || session.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Session expired');
    }
    const user = session.user;
    req.user = { id: user.id, email: user.email, isSuperAdmin: user.isSuperAdmin };

    if (this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN, targets) && !user.isSuperAdmin) {
      throw new ForbiddenException('Super admin only');
    }

    const permission = this.reflector.getAllAndOverride<Permission>(PERMISSION, targets);
    if (permission) {
      const workspaceId = req.params?.workspaceId as string | undefined;
      if (!workspaceId) throw new NotFoundException();
      const m = await this.prisma.membership.findUnique({ where: { userId_workspaceId: { userId: user.id, workspaceId } } });
      if (!m) throw new NotFoundException('Workspace not found');
      if (!can(m.role, permission)) throw new ForbiddenException(`Your role (${m.role}) cannot ${permission}`);
      req.workspace = { id: workspaceId, role: m.role };
    }
    return true;
  }
}
