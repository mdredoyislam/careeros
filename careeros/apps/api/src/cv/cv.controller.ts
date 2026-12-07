import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, CurrentWorkspace, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { CreateCvDto, DuplicateDto, ImportCvDto, SaveVersionDto, ScoreDto, TailorDto, UpdateCvDto, WriteDto } from './dto';
import { CvService } from './cv.service';
import { MAX_IMPORT_BYTES, type UploadedFile as CvFile } from './import';

// Memory storage: the file is parsed and discarded, never written to disk. One file per request.
const upload = FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 5, fieldSize: 1024 } });
const perMinute = (n: number) => ({ default: { limit: () => n * Number(process.env.RATE_LIMIT_SCALE || 1), ttl: 60_000 } });
const need = (f?: CvFile) => { if (!f) throw new BadRequestException('Attach a CV file (PDF, .docx or .txt)'); return f; };

@Controller('workspaces/:workspaceId/cvs')
export class CvController {
  constructor(private cvs: CvService) {}

  /** Which AI engine this workspace gets: 'claude', 'free' or null (rules only). */
  @RequirePermission('content.read')
  @Get('ai-status')
  aiStatus(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.cvs.aiStatus(w.id);
  }

  @RequirePermission('content.read')
  @Get()
  list(@CurrentWorkspace() w: WorkspaceCtx) {
    return this.cvs.list(w.id);
  }

  @RequirePermission('content.write')
  @Post()
  create(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Body() dto: CreateCvDto) {
    return this.cvs.create(u.id, w.id, dto);
  }

  /** New CV from an uploaded file. */
  @RequirePermission('content.write')
  @Throttle(perMinute(10))
  @Post('import')
  @UseInterceptors(upload)
  importNew(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @UploadedFile() file: CvFile | undefined, @Body() dto: ImportCvDto) {
    return this.cvs.importNew(u.id, w.id, need(file), dto);
  }

  @RequirePermission('content.read')
  @Get(':cvId')
  get(@CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string) {
    return this.cvs.get(w.id, id);
  }

  @RequirePermission('content.write')
  @Patch(':cvId')
  update(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: UpdateCvDto) {
    return this.cvs.update(u.id, w.id, id, dto);
  }

  @RequirePermission('content.approve')
  @HttpCode(204)
  @Delete(':cvId')
  remove(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string) {
    return this.cvs.remove(u.id, w.id, id);
  }

  @RequirePermission('content.write')
  @Post(':cvId/duplicate')
  duplicate(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: DuplicateDto) {
    return this.cvs.duplicate(u.id, w.id, id, dto.title);
  }

  @RequirePermission('content.read')
  @Get(':cvId/versions')
  versions(@CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string) {
    return this.cvs.versions(w.id, id);
  }

  @RequirePermission('content.read')
  @Get(':cvId/versions/:number')
  version(@CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Param('number', ParseIntPipe) n: number) {
    return this.cvs.getVersion(w.id, id, n);
  }

  @RequirePermission('content.write')
  @Post(':cvId/versions')
  save(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: SaveVersionDto) {
    return this.cvs.saveVersion(u.id, w.id, id, dto);
  }

  // Scoring is read-only for the CV, so viewers can check it too.
  @RequirePermission('content.read')
  @HttpCode(200)
  @Post(':cvId/score')
  score(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: ScoreDto) {
    return this.cvs.score(u.id, w.id, id, dto.jobDescription, dto.version);
  }

  @RequirePermission('content.write')
  @Post(':cvId/tailor')
  tailor(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: TailorDto) {
    return this.cvs.tailor(u.id, w.id, id, dto);
  }

  @RequirePermission('content.write')
  @HttpCode(200)
  @Post(':cvId/write')
  write(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @Body() dto: WriteDto) {
    return this.cvs.write(u.id, w.id, id, dto);
  }

  /** Updates an existing CV from a file: saved as a new version, so the previous one can be restored. */
  @RequirePermission('content.write')
  @Throttle(perMinute(10))
  @HttpCode(200)
  @Post(':cvId/import')
  @UseInterceptors(upload)
  importInto(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('cvId') id: string, @UploadedFile() file: CvFile | undefined) {
    return this.cvs.importInto(u.id, w.id, id, need(file));
  }
}
