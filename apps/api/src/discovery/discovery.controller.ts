import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { DiscoverySource, LeadStatus } from '@prisma/client';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { DiscoveryService } from './discovery.service';
import { CreateSearchDto, LEAD_STATUSES, SOURCES, UpdateLeadDto, UpdateSearchDto } from './dto';

@Controller('workspaces/:workspaceId/saved-searches')
export class SavedSearchesController {
  constructor(private discovery: DiscoveryService) {}

  @RequirePermission('workspace.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.discovery.listSearches(w.id);
  }

  @RequirePermission('content.write')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateSearchDto) {
    return this.discovery.createSearch(u.id, w.id, dto);
  }

  @RequirePermission('workspace.read')
  @Get(':id')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.discovery.getSearch(w.id, id);
  }

  @RequirePermission('content.write')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: UpdateSearchDto) {
    return this.discovery.updateSearch(u.id, w.id, id, dto);
  }

  @RequirePermission('content.write')
  @HttpCode(204)
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.discovery.deleteSearch(u.id, w.id, id);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':id/run')
  run(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.discovery.runNow(u.id, w.id, id);
  }
}

@Controller('workspaces/:workspaceId/leads')
export class LeadsController {
  constructor(private discovery: DiscoveryService) {}

  @RequirePermission('workspace.read')
  @Get()
  list(
    @CurrentWorkspace() w: WorkspaceCtx,
    @Query('status') status?: string, @Query('searchId') searchId?: string, @Query('source') source?: string, @Query('minScore') minScore?: string, @Query('cursor') cursor?: string,
  ) {
    const min = Number(minScore);
    return this.discovery.listLeads(w.id, {
      status: (LEAD_STATUSES as readonly string[]).includes(status ?? '') ? (status as LeadStatus) : undefined,
      searchId: typeof searchId === 'string' && searchId ? searchId : undefined,
      source: (SOURCES as readonly string[]).includes(source ?? '') ? (source as DiscoverySource) : undefined,
      minScore: minScore != null && minScore !== '' && Number.isInteger(min) && min >= 0 && min <= 100 ? min : undefined,
      cursor: typeof cursor === 'string' && cursor ? cursor : undefined,
    });
  }

  @RequirePermission('content.write')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: UpdateLeadDto) {
    return this.discovery.setLeadStatus(u.id, w.id, id, dto.status);
  }

  @RequirePermission('content.write')
  @Post(':id/import')
  import(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.discovery.importLead(u.id, w.id, id);
  }
}
