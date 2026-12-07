import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Response } from 'express';
import type { MeResponse } from '@careeros/shared';
import { AuditService } from '../common/audit.service';
import type { Env } from '../config/env';
import * as templates from '../mail/templates';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { uniqueSlug } from '../workspaces/slug';
import type { LoginDto, RegisterDto } from './dto';
import { dummyHash, hashPassword, verifyPassword } from './password';
import { UserTokensService } from './user-tokens.service';
import { ACCESS_COOKIE, type ClientMeta, type IssuedTokens, REFRESH_COOKIE, sha256, TokensService } from './tokens.service';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private tokens: TokensService,
    private audit: AuditService,
    private config: ConfigService<Env, true>,
    private mail: MailService,
    private userTokens: UserTokensService,
  ) {}

  private link(path: string, token: string) {
    return `${this.config.get('APP_URL', { infer: true })}${path}?token=${encodeURIComponent(token)}`;
  }

  async register(dto: RegisterDto, meta: ClientMeta) {
    if (await this.prisma.user.findUnique({ where: { email: dto.email } })) throw new ConflictException('An account with this email already exists');
    const wsName = dto.workspaceName || `${dto.name.split(' ')[0]}'s workspace`;
    const user = await this.prisma.user.create({
      data: {
        email: dto.email, name: dto.name, passwordHash: await hashPassword(dto.password), lastLoginAt: new Date(),
        memberships: { create: { role: 'OWNER', workspace: { create: { name: wsName, slug: await uniqueSlug(this.prisma, wsName) } } } },
      },
      include: { memberships: true },
    });
    await this.audit.record({ action: 'user.registered', actorId: user.id, workspaceId: user.memberships[0].workspaceId, target: user.email });
    await this.sendVerification(user);
    return { userId: user.id, tokens: await this.tokens.issue(user.id, meta) };
  }

  async login(dto: LoginDto, meta: ClientMeta) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    const ok = await verifyPassword(dto.password, user?.passwordHash ?? (await dummyHash()));
    if (!user || !ok) throw new UnauthorizedException('Wrong email or password');
    if (user.status !== 'ACTIVE') throw new ForbiddenException('This account is suspended');
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({ action: 'user.login', actorId: user.id, target: meta.ip });
    return { userId: user.id, tokens: await this.tokens.issue(user.id, meta) };
  }

  async sendVerification(user: { id: string; name: string; email: string }) {
    const token = await this.userTokens.create(user.id, 'VERIFY_EMAIL');
    await this.mail.send(user.email, templates.verifyEmail({ name: user.name, url: this.link('/verify-email', token) }));
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) throw new BadRequestException('Your email is already verified');
    await this.sendVerification(user);
  }

  async verifyEmail(token: string) {
    const userId = await this.userTokens.consume(token, 'VERIFY_EMAIL');
    if (!userId) throw new BadRequestException('This verification link is invalid or has expired');
    await this.prisma.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
    await this.audit.record({ action: 'user.email_verified', actorId: userId });
  }

  /** Always resolves the same way, so the response never reveals whether an account exists. */
  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;
    const token = await this.userTokens.create(user.id, 'RESET_PASSWORD');
    await this.mail.send(user.email, templates.resetPassword({ name: user.name, url: this.link('/reset-password', token) }));
    await this.audit.record({ action: 'user.password_reset_requested', actorId: user.id });
  }

  async resetPassword(token: string, password: string) {
    const userId = await this.userTokens.consume(token, 'RESET_PASSWORD');
    if (!userId) throw new BadRequestException('This reset link is invalid or has expired');
    // The reset link proves the person controls the inbox, so the email counts as verified too.
    const user = await this.prisma.user.update({
      where: { id: userId }, data: { passwordHash: await hashPassword(password), emailVerifiedAt: { set: new Date() } },
    });
    await this.tokens.revokeAllForUser(user.id);
    await this.audit.record({ action: 'user.password_reset', actorId: user.id });
  }

  refresh(token: string, meta: ClientMeta) {
    return this.tokens.rotate(token, meta);
  }

  async logout(refresh?: string, access?: string) {
    if (refresh) {
      const s = await this.prisma.session.findUnique({ where: { tokenHash: sha256(refresh) } });
      if (s) return this.tokens.revokeFamily(s.familyId);
    }
    const payload = access ? await this.tokens.verifyAccess(access) : null;
    if (payload) {
      const s = await this.prisma.session.findUnique({ where: { id: payload.sid } });
      if (s) await this.tokens.revokeFamily(s.familyId);
    }
  }

  async me(userId: string): Promise<MeResponse> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: { include: { workspace: true }, orderBy: { createdAt: 'asc' } } },
    });
    return {
      user: {
        id: u.id, email: u.email, name: u.name, isSuperAdmin: u.isSuperAdmin, status: u.status,
        emailVerified: !!u.emailVerifiedAt, createdAt: u.createdAt.toISOString(),
      },
      workspaces: u.memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, slug: m.workspace.slug, plan: m.workspace.plan, role: m.role })),
    };
  }

  private cookieBase(): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', secure: this.config.get('COOKIE_SECURE', { infer: true }), path: '/' };
  }

  setCookies(res: Response, t: IssuedTokens) {
    // Access cookie lives as long as the refresh cookie; the JWT inside expires on its own (ACCESS_TOKEN_TTL).
    res.cookie(ACCESS_COOKIE, t.access, { ...this.cookieBase(), expires: t.refreshExpires });
    res.cookie(REFRESH_COOKIE, t.refresh, { ...this.cookieBase(), path: '/api/auth', expires: t.refreshExpires });
  }

  clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, this.cookieBase());
    res.clearCookie(REFRESH_COOKIE, { ...this.cookieBase(), path: '/api/auth' });
  }
}
