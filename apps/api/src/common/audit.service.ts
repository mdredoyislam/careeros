import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEvent {
  action: string;
  actorId?: string | null;
  workspaceId?: string | null;
  target?: string;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  private log = new Logger('Audit');
  constructor(private prisma: PrismaService) {}

  async record(e: AuditEvent) {
    try {
      await this.prisma.auditLog.create({
        data: { action: e.action, actorId: e.actorId ?? null, workspaceId: e.workspaceId ?? null, target: e.target, metadata: e.metadata },
      });
    } catch (err) {
      // Never fail the user's request because an audit row could not be written.
      this.log.error(`failed to write audit ${e.action}: ${(err as Error).message}`);
    }
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
