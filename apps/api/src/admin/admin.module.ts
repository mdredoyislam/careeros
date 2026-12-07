import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { AdminStats } from '@careeros/shared';
import { Prisma } from '@prisma/client';
import { TokensService } from '../auth/tokens.service';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../common/audit.service';
import { CurrentUser, SuperAdminOnly, type AuthUser } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

class ListQuery {
  @IsOptional() @Transform(({ value }) => String(value).trim()) @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Transform(({ value }) => Math.max(1, parseInt(value, 10) || 1)) page?: number;
}
class UserStatusDto { @IsIn(['ACTIVE', 'SUSPENDED']) status: 'ACTIVE' | 'SUSPENDED'; }
class PlanDto { @IsIn(['FREE', 'PRO']) plan: 'FREE' | 'PRO'; }

const PAGE = 20;

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService, private audit: AuditService, private tokens: TokensService) {}

  async stats(): Promise<AdminStats> {
    const since = new Date(Date.now() - 13 * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    const [users, suspendedUsers, workspaces, proWorkspaces, signupsLast7d, byDay] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.workspace.count(),
      this.prisma.workspace.count({ where: { plan: 'PRO' } }),
      this.prisma.user.count({ where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
      this.prisma.$queryRaw<{ d: Date; c: bigint }[]>(
        Prisma.sql`SELECT date_trunc('day', "createdAt") AS d, count(*) AS c FROM "User" WHERE "createdAt" >= ${since} GROUP BY 1 ORDER BY 1`,
      ),
    ]);
    const counts = new Map(byDay.map((r) => [r.d.toISOString().slice(0, 10), Number(r.c)]));
    const signupsByDay = Array.from({ length: 14 }, (_, i) => {
      const date = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      return { date, count: counts.get(date) ?? 0 };
    });
    const month = new Date(Date.now() - 30 * 86_400_000);
    const [pendingPayments, revenue, apps, apps30, byAgent, runs30, bySource] = await Promise.all([
      this.prisma.upgradeRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.upgradeRequest.aggregate({ where: { status: 'APPROVED', paymentMethod: 'BKASH' }, _sum: { amount: true } }),
      this.prisma.application.count(),
      this.prisma.application.count({ where: { createdAt: { gte: month } } }),
      this.prisma.application.count({ where: { submitState: 'DONE' } }),
      this.prisma.agentRun.count({ where: { createdAt: { gte: month } } }),
      this.prisma.jobLead.groupBy({ by: ['source'], _count: { _all: true }, where: { foundAt: { gte: month } } }),
    ]);
    return {
      users, activeUsers: users - suspendedUsers, suspendedUsers, workspaces, proWorkspaces, signupsLast7d, signupsByDay,
      pendingPayments, revenueBdt: revenue._sum.amount ?? 0, applications: { total: apps, last30d: apps30, submittedByAgent: byAgent }, agentRunsLast30d: runs30,
      leadsBySource: bySource.map((r) => ({ source: r.source, count: r._count._all })).sort((a, b) => b.count - a.count),
    };
  }

  async users({ q, page = 1 }: ListQuery) {
    const where: Prisma.UserWhereInput = q ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {};
    const [total, items] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE,
        select: { id: true, email: true, name: true, isSuperAdmin: true, status: true, createdAt: true, lastLoginAt: true, _count: { select: { memberships: true } } },
      }),
    ]);
    return { total, page, pageSize: PAGE, items };
  }

  async setUserStatus(actor: AuthUser, id: string, status: 'ACTIVE' | 'SUSPENDED') {
    if (id === actor.id) throw new BadRequestException('You cannot change your own status');
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (user.isSuperAdmin && status === 'SUSPENDED') throw new BadRequestException('Super admins cannot be suspended here');
    await this.prisma.user.update({ where: { id }, data: { status } });
    if (status === 'SUSPENDED') await this.tokens.revokeAllForUser(id);
    await this.audit.record({ action: `admin.user_${status === 'SUSPENDED' ? 'suspended' : 'reactivated'}`, actorId: actor.id, target: user.email });
    return { id, status };
  }

  async workspaces({ q, page = 1 }: ListQuery) {
    const where: Prisma.WorkspaceWhereInput = q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q, mode: 'insensitive' } }] } : {};
    const [total, items] = await Promise.all([
      this.prisma.workspace.count({ where }),
      this.prisma.workspace.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE,
        select: {
          id: true, name: true, slug: true, plan: true, createdAt: true, _count: { select: { memberships: true } },
          memberships: { where: { role: 'OWNER' }, take: 1, select: { user: { select: { email: true } } } },
        },
      }),
    ]);
    return { total, page, pageSize: PAGE, items: items.map(({ memberships, ...w }) => ({ ...w, owner: memberships[0]?.user.email ?? null })) };
  }

  async setPlan(actor: AuthUser, id: string, plan: 'FREE' | 'PRO') {
    const ws = await this.prisma.workspace.update({ where: { id }, data: { plan } }).catch(() => null);
    if (!ws) throw new NotFoundException('Workspace not found');
    await this.audit.record({ action: 'admin.plan_changed', actorId: actor.id, workspaceId: id, metadata: { plan } });
    return ws;
  }

  auditLog(page = 1) {
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50,
      include: { actor: { select: { id: true, name: true, email: true } }, workspace: { select: { id: true, name: true } } },
    });
  }
}

@SuperAdminOnly()
@Controller('admin')
export class AdminController {
  constructor(private admin: AdminService) {}

  @Get('stats') stats() { return this.admin.stats(); }
  @Get('users') users(@Query() q: ListQuery) { return this.admin.users(q); }
  @Get('workspaces') workspaces(@Query() q: ListQuery) { return this.admin.workspaces(q); }
  @Get('audit') audit(@Query() q: ListQuery) { return this.admin.auditLog(q.page); }

  @Patch('users/:id/status')
  status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UserStatusDto) { return this.admin.setUserStatus(u, id, dto.status); }

  @Patch('workspaces/:id/plan')
  plan(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PlanDto) { return this.admin.setPlan(u, id, dto.plan); }
}

@Module({ imports: [AuthModule], controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
