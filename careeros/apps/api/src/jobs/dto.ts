import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';
import { STATUSES, type AppStatus } from './pipeline';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Empty optional strings from forms mean "not set", not "set to empty".
const trimOrUndef = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

export class ImportJobDto {
  @Transform(trim) @IsString() @MaxLength(2000)
  url: string;
}

export class CreateJobDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(200)
  title: string;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(200)
  company: string;

  @Transform(trim) @IsString() @MinLength(20) @MaxLength(50_000)
  description: string;

  @IsOptional() @Transform(trimOrUndef) @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(2000)
  url?: string;

  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(200)
  location?: string;

  @IsOptional() @IsBoolean()
  remote?: boolean;

  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(100)
  salary?: string;

  /** The employer takes CVs by email. */
  @IsOptional() @Transform(trimOrUndef) @IsEmail() @MaxLength(254)
  applyEmail?: string;
}

export class CreateApplicationDto {
  @IsString() @MaxLength(40)
  jobId: string;

  @IsOptional() @IsString() @MaxLength(40)
  cvVersionId?: string;

  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(5000)
  notes?: string;
}

export class UpdateApplicationDto {
  @IsOptional() @IsString() @MaxLength(40)
  cvVersionId?: string;

  @IsOptional() @IsString() @MaxLength(20_000)
  coverLetter?: string;

  @IsOptional() @IsString() @MaxLength(5000)
  notes?: string;
}

export class CoverLetterDto {
  @IsOptional() @IsString() @MaxLength(40)
  cvVersionId?: string;
}

export class TransitionDto {
  @IsIn(STATUSES)
  to: AppStatus;

  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(2000)
  note?: string;

  /** With to=APPROVED: let the agent apply on the job site once approved. */
  @IsOptional() @IsBoolean()
  autoSubmit?: boolean;
}
