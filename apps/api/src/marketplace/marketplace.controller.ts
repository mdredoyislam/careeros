import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Patch, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { BrowserLoginDto, CreateGigDto, CreateProfileDto, CreateProposalDto, DecideDto, RunTaskDto, SearchDto, UpdateTaskDto } from './dto';
import { MarketplaceService } from './marketplace.service';

@Controller('workspaces/:workspaceId/marketplace')
export class MarketplaceController {
  constructor(private m: MarketplaceService) {}

  // ---- accounts ----

  @RequirePermission('workspace.read')
  @Get('connections')
  connections(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.m.connections(w.id);
  }

  /** Opens a visible Chrome window on the API machine for the user to sign in (or fix a challenge) by hand. */
  @RequirePermission('connections.manage')
  @HttpCode(202)
  @Post('connections/:connectionId/browser-login')
  browserLogin(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('connectionId') id: string, @Body() dto: BrowserLoginDto) {
    return this.m.browserLogin(u.id, w.id, id, dto);
  }

  @RequirePermission('connections.manage')
  @HttpCode(204)
  @Delete('connections/:connectionId/browser-login')
  async forget(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('connectionId') id: string) {
    await this.m.forgetSession(u.id, w.id, id);
  }

  @RequirePermission('workspace.read')
  @Get('jobs/:jobId')
  job(@CurrentWorkspace() w: WorkspaceCtx, @Param('jobId') id: string) {
    return this.m.browserJob(w.id, id);
  }

  // ---- Upwork projects ----

  @RequirePermission('content.write')
  @HttpCode(202)
  @Post('upwork/search')
  search(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: SearchDto) {
    return this.m.startSearch(u.id, w.id, dto);
  }

  @RequirePermission('workspace.read')
  @Get('upwork/leads')
  leads(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.m.leads(w.id);
  }

  // ---- tasks ----

  @RequirePermission('workspace.read')
  @Get('tasks')
  list(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.m.list(w.id);
  }

  @RequirePermission('workspace.read')
  @Get('tasks/:taskId')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string) {
    return this.m.get(w.id, id);
  }

  @RequirePermission('workspace.read')
  @Get('tasks/:taskId/screenshot')
  async screenshot(@CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string, @Res({ passthrough: true }) res: Response) {
    const png = await this.m.screenshot(w.id, id);
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' });
    return new StreamableFile(png);
  }

  @RequirePermission('content.write')
  @Post('tasks/proposal')
  draftProposal(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateProposalDto) {
    return this.m.draftProposal(u.id, w.id, dto);
  }

  @RequirePermission('content.write')
  @Post('tasks/gig')
  draftGig(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateGigDto) {
    return this.m.draftGig(u.id, w.id, dto);
  }

  // ---- profiles ----

  /** The current CV-based suggestion for the before/after preview. Template only, nothing is stored. */
  @RequirePermission('workspace.read')
  @Get('profile-suggestion')
  profileSuggestion(@CurrentWorkspace() w: WorkspaceCtx, @Query('connectionId') connectionId?: string, @Query('cvId') cvId?: string) {
    if (!connectionId || connectionId.length > 40) throw new BadRequestException('connectionId is required');
    return this.m.profileSuggestion(w.id, connectionId, cvId && cvId.length <= 40 ? cvId : undefined);
  }

  @RequirePermission('content.write')
  @Post('tasks/profile')
  draftProfile(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateProfileDto) {
    return this.m.draftProfile(u.id, w.id, dto);
  }

  // Role checks for the transitions live in rules.ts (checkAction), so members get a clear 403 from one place.
  @RequirePermission('workspace.read')
  @Patch('tasks/:taskId')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string, @Body() dto: UpdateTaskDto) {
    return this.m.update({ id: u.id, role: w.role }, w.id, id, dto);
  }

  @RequirePermission('workspace.read')
  @HttpCode(200)
  @Post('tasks/:taskId/request-approval')
  request(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string) {
    return this.m.requestApproval({ id: u.id, role: w.role }, w.id, id);
  }

  @RequirePermission('workspace.read')
  @HttpCode(200)
  @Post('tasks/:taskId/approve')
  approve(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string, @Body() dto: DecideDto) {
    return this.m.decide({ id: u.id, role: w.role }, w.id, id, true, dto);
  }

  @RequirePermission('workspace.read')
  @HttpCode(200)
  @Post('tasks/:taskId/decline')
  decline(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string, @Body() dto: DecideDto) {
    return this.m.decide({ id: u.id, role: w.role }, w.id, id, false, dto);
  }

  @RequirePermission('workspace.read')
  @HttpCode(200)
  @Post('tasks/:taskId/cancel')
  cancel(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string) {
    return this.m.cancel({ id: u.id, role: w.role }, w.id, id);
  }

  @RequirePermission('workspace.read')
  @HttpCode(202)
  @Post('tasks/:taskId/run')
  run(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('taskId') id: string, @Body() dto: RunTaskDto) {
    return this.m.run({ id: u.id, role: w.role }, w.id, id, dto);
  }
}
