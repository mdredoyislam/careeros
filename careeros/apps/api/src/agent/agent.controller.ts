import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { AgentService } from './agent.service';
import { ListRunsQuery, StartRunDto } from './dto';

@Controller('workspaces/:workspaceId/agent/runs')
export class AgentController {
  constructor(private agent: AgentService) {}

  @RequirePermission('content.write')
  @Post()
  start(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: StartRunDto) {
    return this.agent.start(u.id, w.id, dto.searchId);
  }

  @RequirePermission('workspace.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx, @Query() q: ListRunsQuery) {
    return this.agent.list(w.id, q.page, q.pageSize);
  }

  @RequirePermission('workspace.read')
  @Get(':runId')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('runId') id: string) {
    return this.agent.get(w.id, id);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':runId/cancel')
  cancel(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('runId') id: string) {
    return this.agent.cancel(u.id, w.id, id);
  }
}
