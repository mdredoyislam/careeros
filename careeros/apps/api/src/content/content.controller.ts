import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { ContentService } from './content.service';
import { CreatePostDto, DraftDto, MarkPublishedDto, NoteDto, ScheduleDto, UpdatePostDto } from './dto';
import { POST_STATUSES } from './workflow';

const actor = (u: AuthUser, w: WorkspaceCtx) => ({ id: u.id, role: w.role });

@Controller('workspaces/:workspaceId/posts')
export class ContentController {
  constructor(private content: ContentService) {}

  @RequirePermission('content.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx, @Query('status') status?: string) {
    return this.content.list(w.id, POST_STATUSES.find((s) => s === status));
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post('draft')
  draft(@CurrentWorkspace() w: WorkspaceCtx, @Body() dto: DraftDto) {
    return this.content.draft(w.id, dto);
  }

  @RequirePermission('content.write')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreatePostDto) {
    return this.content.create(actor(u, w), w.id, dto);
  }

  @RequirePermission('content.read')
  @Get(':postId')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string) {
    return this.content.get(w.id, id);
  }

  @RequirePermission('content.write')
  @Patch(':postId')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: UpdatePostDto) {
    return this.content.update(actor(u, w), w.id, id, dto);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':postId/submit')
  submit(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string) {
    return this.content.submit(actor(u, w), w.id, id);
  }

  @RequirePermission('content.approve')
  @HttpCode(200)
  @Post(':postId/approve')
  approve(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: NoteDto) {
    return this.content.approve(actor(u, w), w.id, id, dto.note);
  }

  @RequirePermission('content.approve')
  @HttpCode(200)
  @Post(':postId/reject')
  reject(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: NoteDto) {
    return this.content.reject(actor(u, w), w.id, id, dto.note);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':postId/schedule')
  schedule(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: ScheduleDto) {
    return this.content.schedule(actor(u, w), w.id, id, dto.scheduledFor, { autoPublish: dto.autoPublish, connectionId: dto.connectionId });
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':postId/mark-published')
  markPublished(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: MarkPublishedDto) {
    return this.content.markPublished(actor(u, w), w.id, id, dto.externalUrl);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':postId/cancel')
  cancel(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('postId') id: string, @Body() dto: NoteDto) {
    return this.content.cancel(actor(u, w), w.id, id, dto.note);
  }
}
