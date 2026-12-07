import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { ApplyService } from './apply.service';

@Controller('workspaces/:workspaceId/applications/:id/auto-submit')
export class ApplyController {
  constructor(private apply: ApplyService) {}

  // Approvers only: letting the agent press Submit is part of approving.
  @RequirePermission('content.approve')
  @HttpCode(200)
  @Post()
  enqueue(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.apply.enqueue({ id: u.id, role: w.role }, w.id, id);
  }

  @RequirePermission('content.approve')
  @HttpCode(200)
  @Post('cancel')
  cancel(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.apply.cancel({ id: u.id, role: w.role }, w.id, id);
  }
}
