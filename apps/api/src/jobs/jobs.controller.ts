import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { CoverLetterDto, CreateApplicationDto, CreateJobDto, ImportJobDto, TransitionDto, UpdateApplicationDto } from './dto';
import { JobsService } from './jobs.service';
import { STATUSES, type AppStatus } from './pipeline';

@Controller('workspaces/:workspaceId/jobs')
export class JobsController {
  constructor(private jobs: JobsService) {}

  @RequirePermission('content.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.jobs.listJobs(w.id);
  }

  @RequirePermission('content.write')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateJobDto) {
    return this.jobs.createJob(u.id, w.id, dto);
  }

  @RequirePermission('content.write')
  @Post('import')
  import(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: ImportJobDto) {
    return this.jobs.importJob(u.id, w.id, dto.url);
  }

  @RequirePermission('content.read')
  @Get(':jobId')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('jobId') id: string) {
    return this.jobs.getJob(w.id, id);
  }

  @RequirePermission('content.read')
  @Get(':jobId/match')
  match(@CurrentWorkspace() w: WorkspaceCtx, @Param('jobId') id: string, @Query('cvVersionId') cvVersionId: string) {
    return this.jobs.score(w.id, id, String(cvVersionId ?? ''));
  }

  @RequirePermission('content.write')
  @HttpCode(204)
  @Delete(':jobId')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('jobId') id: string) {
    return this.jobs.deleteJob(u.id, w.id, id);
  }
}

@Controller('workspaces/:workspaceId/applications')
export class ApplicationsController {
  constructor(private jobs: JobsService) {}

  @RequirePermission('content.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx, @Query('status') status?: string) {
    return this.jobs.listApplications(w.id, (STATUSES as readonly string[]).includes(status ?? '') ? (status as AppStatus) : undefined);
  }

  @RequirePermission('content.write')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateApplicationDto) {
    return this.jobs.createApplication(u.id, w.id, dto);
  }

  @RequirePermission('content.read')
  @Get(':id')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.jobs.getApplication(w.id, id, w.role);
  }

  @RequirePermission('content.write')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: UpdateApplicationDto) {
    return this.jobs.updateApplication(u.id, w.id, id, dto);
  }

  @RequirePermission('content.write')
  @Post(':id/cover-letter')
  coverLetter(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: CoverLetterDto) {
    return this.jobs.generateCoverLetter(u.id, w.id, id, dto.cvVersionId);
  }

  // content.write gets members in; pipeline.ts decides per edge (approve/reject need content.approve).
  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':id/transition')
  transition(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string, @Body() dto: TransitionDto) {
    return this.jobs.transition({ id: u.id, role: w.role }, w.id, id, dto.to, dto.note, { autoSubmit: dto.autoSubmit });
  }

  @RequirePermission('content.write')
  @HttpCode(204)
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('id') id: string) {
    return this.jobs.deleteApplication(u.id, w.id, id);
  }
}
