import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from '@careeros/shared';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSION = 'permission';
/** Route requires a membership in the :workspaceId workspace whose role grants this permission. */
export const RequirePermission = (p: Permission) => SetMetadata(PERMISSION, p);

export const SUPER_ADMIN = 'superAdmin';
export const SuperAdminOnly = () => SetMetadata(SUPER_ADMIN, true);

export interface AuthUser { id: string; email: string; isSuperAdmin: boolean }
export interface WorkspaceCtx { id: string; role: Role }

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
export const CurrentWorkspace = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceCtx => ctx.switchToHttp().getRequest().workspace);
