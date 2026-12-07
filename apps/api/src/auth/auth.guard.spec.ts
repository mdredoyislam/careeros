import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth.guard';
import { PERMISSION, SUPER_ADMIN, IS_PUBLIC } from '../common/decorators';

// Unit-level check of the guard's decision table with mocked token + DB lookups.
function setup(opts: { meta?: Record<string, unknown>; payload?: object | null; session?: object | null; membership?: object | null; params?: object }) {
  const reflector = { getAllAndOverride: (key: string) => opts.meta?.[key] } as unknown as Reflector;
  const tokens = { verifyAccess: jest.fn().mockResolvedValue(opts.payload ?? null) };
  const prisma = {
    session: { findUnique: jest.fn().mockResolvedValue(opts.session ?? null) },
    membership: { findUnique: jest.fn().mockResolvedValue(opts.membership ?? null) },
  };
  const req: Record<string, unknown> = { headers: {}, cookies: { cos_at: 'tok' }, params: opts.params ?? {} };
  const ctx = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => req }) };
  const guard = new AuthGuard(reflector, tokens as never, prisma as never);
  return { run: () => guard.canActivate(ctx as never), req };
}

const user = { id: 'u1', email: 'a@b.c', isSuperAdmin: false, status: 'ACTIVE' };
const live = { userId: 'u1', revokedAt: null, user };
const payload = { sub: 'u1', sid: 's1' };

describe('AuthGuard', () => {
  it('lets @Public routes through without a token', async () => {
    await expect(setup({ meta: { [IS_PUBLIC]: true } }).run()).resolves.toBe(true);
  });

  it('rejects missing/invalid tokens and revoked sessions', async () => {
    await expect(setup({}).run()).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup({ payload, session: { ...live, revokedAt: new Date() } }).run()).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(setup({ payload, session: { ...live, user: { ...user, status: 'SUSPENDED' } } }).run()).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('enforces super admin', async () => {
    await expect(setup({ meta: { [SUPER_ADMIN]: true }, payload, session: live }).run()).rejects.toBeInstanceOf(ForbiddenException);
    const ok = setup({ meta: { [SUPER_ADMIN]: true }, payload, session: { ...live, user: { ...user, isSuperAdmin: true } } });
    await expect(ok.run()).resolves.toBe(true);
  });

  it('returns 404 for non-members and 403 for insufficient role', async () => {
    const params = { workspaceId: 'w1' };
    await expect(setup({ meta: { [PERMISSION]: 'workspace.read' }, payload, session: live, params }).run()).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setup({ meta: { [PERMISSION]: 'workspace.update' }, payload, session: live, params, membership: { role: 'VIEWER' } }).run(),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const ok = setup({ meta: { [PERMISSION]: 'workspace.update' }, payload, session: live, params, membership: { role: 'ADMIN' } });
    await expect(ok.run()).resolves.toBe(true);
    expect(ok.req.workspace).toEqual({ id: 'w1', role: 'ADMIN' });
  });
});
