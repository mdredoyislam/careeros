import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { TEMPLATES, type CvTemplate } from './cv.schema';
import { WRITE_TARGETS, type WriteTarget } from './write';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateCvDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  title: string;

  @IsOptional() @IsIn(TEMPLATES)
  template?: CvTemplate;

  // Shape is validated by the zod schema in the service, so the whole object passes the whitelist.
  @IsOptional() @IsObject()
  content?: Record<string, unknown>;
}

export class UpdateCvDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  title?: string;

  @IsOptional() @IsIn(TEMPLATES)
  template?: CvTemplate;
}

export class SaveVersionDto {
  @IsObject()
  content: Record<string, unknown>;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  note?: string;

  // Saving a previewed tailoring. The server re-runs the fact guard against the latest version, so this can't smuggle in facts.
  @IsOptional() @IsIn(['AI_TAILORED', 'RULES_TAILORED'])
  source?: 'AI_TAILORED' | 'RULES_TAILORED';

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  jobTitle?: string;
}

export class ScoreDto {
  @IsOptional() @IsString() @MaxLength(20000)
  jobDescription?: string;

  /** Version number to score; defaults to the latest. */
  @IsOptional() @IsInt() @Min(1)
  version?: number;
}

export class TailorDto {
  @Transform(trim) @IsString() @MinLength(20) @MaxLength(20000)
  jobDescription: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  jobTitle?: string;

  /** Preview only: return the tailored content without saving (the UI shows the changes first). */
  @IsOptional() @IsBoolean()
  preview?: boolean;
}

export class DuplicateDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  title?: string;
}

export class WriteDto {
  @IsIn(WRITE_TARGETS)
  target: WriteTarget;

  /** Experience or project index for bullet rewrites. */
  @IsOptional() @IsInt() @Min(0)
  index?: number;

  /** The editor's unsaved content; the guard checks against this, so nothing outside it can appear. */
  @IsObject()
  content: Record<string, unknown>;
}

/** Multipart fields that come with an uploaded CV file. */
export class ImportCvDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  title?: string;

  @IsOptional() @IsIn(TEMPLATES)
  template?: CvTemplate;
}
