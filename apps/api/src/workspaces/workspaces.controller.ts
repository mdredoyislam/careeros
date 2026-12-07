import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { AcceptInviteDto, CreateWorkspaceDto, InviteDto, UpdateRoleDto, UpdateWorkspaceDto } from './dto';
import { WorkspacesService } from './workspaces.service';

@Controller('workspaces')
export class WorkspacesController {
  constructor(private ws: WorkspacesService) {}

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateWorkspaceDto) {
    return this.ws.create(u.id, dto.name);
  }

  @HttpCode(200)
  @Post('invitations/accept')
  accept(@CurrentUser() u: AuthUser, @Body() dto: AcceptInviteDto) {
    return this.ws.accept(u, dto.token);
  }

  @RequirePermission('workspace.read')
  @Get(':workspaceId')
  get(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.ws.get(w.id, w.role);
  }

  @RequirePermission('workspace.read')
  @Get(':workspaceId/overview')
  overview(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.ws.overview(w.id);
  }

  @RequirePermission('workspace.update')
  @Patch(':workspaceId')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: UpdateWorkspaceDto) {
    return this.ws.update(u.id, w.id, dto.name);
  }

  @RequirePermission('workspace.delete')
  @HttpCode(204)
  @Delete(':workspaceId')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx) {
    return this.ws.remove(u.id, w.id);
  }

  @RequirePermission('members.read')
  @Get(':workspaceId/members')
  members(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.ws.members(w.id);
  }

  @RequirePermission('members.updateRole')
  @Patch(':workspaceId/members/:memberId')
  updateRole(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('memberId') id: string, @Body() dto: UpdateRoleDto) {
    return this.ws.updateRole({ id: u.id, role: w.role }, w.id, id, dto.role);
  }

  // Readable by every member so anyone can leave; the service enforces rank for removing others.
  @RequirePermission('workspace.read')
  @HttpCode(204)
  @Delete(':workspaceId/members/:memberId')
  removeMember(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('memberId') id: string) {
    return this.ws.removeMember({ id: u.id, role: w.role }, w.id, id);
  }

  @RequirePermission('members.invite')
  @Get(':workspaceId/invitations')
  invitations(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.ws.invitations(w.id);
  }

  @RequirePermission('members.invite')
  @Post(':workspaceId/invitations')
  invite(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: InviteDto) {
    return this.ws.invite({ id: u.id, role: w.role }, w.id, dto.email, dto.role);
  }

  @RequirePermission('members.invite')
  @HttpCode(204)
  @Delete(':workspaceId/invitations/:inviteId')
  revokeInvite(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('inviteId') id: string) {
    return this.ws.revokeInvite(u.id, w.id, id);
  }

  @RequirePermission('audit.read')
  @Get(':workspaceId/audit')
  audit(@CurrentWorkspace() w: WorkspaceCtx, @Query('cursor') cursor?: string) {
    return this.ws.auditLog(w.id, cursor);
  }
}
