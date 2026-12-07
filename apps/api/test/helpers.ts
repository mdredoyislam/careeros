// Shared e2e bootstrap. Each spec file gets its own app instance against the careeros_test DB and real Redis/Mailpit.
// Specs run serially (--runInBand) and each starts from an empty DB, so leftovers from an earlier run never collide.
// Tests use Redis db 1 (see test:e2e) so a running dev API's workers cannot steal test jobs.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

export const H = { 'X-Requested-With': 'careeros' };
export const PW = 'Str0ng-Passw0rd';

export async function bootApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  process.env.RATE_LIMIT_PER_MIN = '10000';
  process.env.RATE_LIMIT_SCALE = '100';
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  const prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe('TRUNCATE "User","Workspace" CASCADE');
  return { app, prisma };
}

/** Registers a user and returns a cookie-carrying agent, the /me body and their first workspace id. */
export async function signup(app: INestApplication, name: string, email: string) {
  const a = request.agent(app.getHttpServer());
  const res = await a.post('/api/auth/register').set(H).send({ name, email, password: PW }).expect(201);
  return { a, me: res.body, ws: res.body.workspaces[0].id as string };
}

/** Adds `email`'s user to `workspaceId` with `role` directly (skips the invite flow). */
export async function addMember(prisma: PrismaService, workspaceId: string, email: string, role: 'ADMIN' | 'MEMBER' | 'VIEWER') {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await prisma.membership.create({ data: { userId: user.id, workspaceId, role } });
}

export async function setPlan(prisma: PrismaService, workspaceId: string, plan: 'FREE' | 'PRO') {
  await prisma.workspace.update({ where: { id: workspaceId }, data: { plan } });
}
