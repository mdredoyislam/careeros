import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { Env } from '../config/env';

export const ACCESS_COOKIE = 'cos_at';
export const REFRESH_COOKIE = 'cos_rt';

/** Rotated refresh tokens presented again within this window are treated as a benign race (two tabs), not theft. */
const REUSE_GRACE_MS = 30_000;

export interface AccessPayload { sub: string; sid: string }
export interface IssuedTokens { access: string; refresh: string; refreshExpires: Date }
export interface ClientMeta { userAgent?: string; ip?: string }

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class TokensService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private config: ConfigService<Env, true>) {}

  /** Starts a new session (new family) or continues an existing family after rotation. */
  async issue(userId: string, meta: ClientMeta, familyId: string = randomUUID()): Promise<IssuedTokens & { sessionId: string }> {
    const refresh = randomBytes(32).toString('base64url');
    const refreshExpires = new Date(Date.now() + this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 86_400_000);
    const session = await this.prisma.session.create({
      data: { userId, familyId, tokenHash: sha256(refresh), expiresAt: refreshExpires, userAgent: meta.userAgent, ip: meta.ip },
    });
    const access = await this.jwt.signAsync({ sub: userId, sid: session.id } satisfies AccessPayload);
    return { access, refresh, refreshExpires, sessionId: session.id };
  }

  async rotate(refreshToken: string, meta: ClientMeta): Promise<IssuedTokens> {
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
    if (!s) throw new UnauthorizedException('Invalid session');
    if (s.revokedAt) {
      const benign = s.replacedBy && Date.now() - s.revokedAt.getTime() < REUSE_GRACE_MS;
      if (!benign) await this.revokeFamily(s.familyId); // replayed old token: assume theft, end every session in the chain
      throw new UnauthorizedException('Session expired');
    }
    if (s.expiresAt < new Date() || s.user.status !== 'ACTIVE') {
      await this.revokeFamily(s.familyId);
      throw new UnauthorizedException('Session expired');
    }
    const next = await this.issue(s.userId, meta, s.familyId);
    // Conditional update: if a parallel request rotated this token first, ours becomes a no-op.
    const { count } = await this.prisma.session.updateMany({
      where: { id: s.id, revokedAt: null }, data: { revokedAt: new Date(), replacedBy: next.sessionId },
    });
    if (count === 0) {
      await this.prisma.session.update({ where: { id: next.sessionId }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Session expired');
    }
    return next;
  }

  async verifyAccess(token: string): Promise<AccessPayload | null> {
    try {
      return await this.jwt.verifyAsync<AccessPayload>(token);
    } catch {
      return null;
    }
  }

  async revokeFamily(familyId: string) {
    await this.prisma.session.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllForUser(userId: string) {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}
