import { Injectable } from '@nestjs/common';
import type { TokenKind } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { sha256 } from './tokens.service';

export const TOKEN_TTL_MS: Record<TokenKind, number> = {
  VERIFY_EMAIL: 24 * 3_600_000,
  RESET_PASSWORD: 3_600_000,
};

/** Single-use emailed tokens. The raw value only ever exists in the email; the DB keeps its hash. */
@Injectable()
export class UserTokensService {
  constructor(private prisma: PrismaService) {}

  /** Issues a fresh token and voids any earlier unused one of the same kind, so only the newest link works. */
  async create(userId: string, kind: TokenKind): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.userToken.updateMany({ where: { userId, kind, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.userToken.create({ data: { userId, kind, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS[kind]) } }),
    ]);
    return token;
  }

  /** Atomically marks the token used. Returns the user id, or null if it is unknown, used, expired or the wrong kind. */
  async consume(token: string, kind: TokenKind): Promise<string | null> {
    const tokenHash = sha256(token);
    const now = new Date();
    const { count } = await this.prisma.userToken.updateMany({ where: { tokenHash, kind, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (!count) return null;
    const row = await this.prisma.userToken.findUniqueOrThrow({ where: { tokenHash } });
    return row.userId;
  }
}
