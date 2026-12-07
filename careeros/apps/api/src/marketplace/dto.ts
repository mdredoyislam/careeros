import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUrl, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrUndef = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
const https = { protocols: ['https'], require_protocol: true };

export class BrowserLoginDto {
  /** login: close as soon as you're signed in. fix: stay open for you to clear a CAPTCHA/2FA, saved when you close it. */
  @IsOptional() @IsIn(['login', 'fix'])
  mode?: 'login' | 'fix';

  /** Open the window on this task's job/gig page. */
  @IsOptional() @IsString() @MaxLength(40)
  taskId?: string;
}

export class SearchDto {
  @IsString() @MaxLength(40)
  connectionId: string;

  @IsOptional() @Transform(trimOrUndef) @IsString() @MinLength(2) @MaxLength(120)
  query?: string;

  @IsOptional() @IsString() @MaxLength(40)
  searchId?: string;
}

export class CreateProposalDto {
  @IsString() @MaxLength(40)
  leadId: string;

  @IsOptional() @IsString() @MaxLength(40)
  connectionId?: string;

  @IsOptional() @IsString() @MaxLength(40)
  cvId?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100_000)
  rate?: number;
}

export class CreateGigDto {
  @Transform(trim) @IsUrl(https) @MaxLength(500)
  gigUrl: string;

  @IsOptional() @IsString() @MaxLength(40)
  connectionId?: string;

  @IsOptional() @IsString() @MaxLength(40)
  cvId?: string;

  /** The gig's current title/description, so the draft keeps its focus. Untrusted text. */
  @IsOptional() @IsString() @MaxLength(5000)
  currentText?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(5) @Max(100_000)
  price?: number;
}

/** What the profile says today, pasted by the user, only for the before/after preview. Never sent to the site or the AI. */
export class ProfileCurrentDto {
  @IsOptional() @IsString() @MaxLength(200)
  title?: string;

  @IsOptional() @IsString() @MaxLength(5000)
  overview?: string;

  @IsOptional() @IsString() @MaxLength(5000)
  description?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(60, { each: true })
  skills?: string[];

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10_000)
  hourlyRate?: number;
}

export class CreateProfileDto {
  @IsString() @MaxLength(40)
  connectionId: string;

  @IsOptional() @IsString() @MaxLength(40)
  cvId?: string;

  /** Upwork: optional (defaults to the settings redirect). Fiverr: required, fiverr.com/<you>. */
  @IsOptional() @Transform(trimOrUndef) @IsUrl(https) @MaxLength(300)
  profileUrl?: string;

  /** Only ever what the user typed; the agent never picks a rate. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(3) @Max(1000)
  hourlyRate?: number;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => ProfileCurrentDto)
  current?: ProfileCurrentDto;
}

export class UpdateTaskDto {
  @IsOptional() @IsString() @MinLength(50) @MaxLength(5000)
  coverLetter?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100_000)
  rate?: number | null;

  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(5000, { each: true })
  answers?: string[];

  @IsOptional() @Transform(trim) @IsUrl(https) @MaxLength(500)
  gigUrl?: string;

  /** Gig title (15-80, checked per kind) or Upwork profile title (up to 70). */
  @IsOptional() @Transform(trim) @IsString() @MinLength(5) @MaxLength(80)
  title?: string;

  /** Gig description (120-1200) or Fiverr profile description (up to 600); checked per kind. */
  @IsOptional() @IsString() @MinLength(30) @MaxLength(1200)
  description?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @MaxLength(20, { each: true })
  tags?: string[];

  @IsOptional() @IsString() @MinLength(100) @MaxLength(3000)
  overview?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(15) @IsString({ each: true }) @MaxLength(50, { each: true })
  skills?: string[];

  @IsOptional() @Type(() => Number) @IsNumber() @Min(3) @Max(1000)
  hourlyRate?: number | null;

  @IsOptional() @Transform(trimOrUndef) @IsUrl(https) @MaxLength(300)
  profileUrl?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(5) @Max(100_000)
  price?: number | null;
}

export class DecideDto {
  @IsOptional() @Transform(trimOrUndef) @IsString() @MaxLength(500)
  note?: string;
}

export class RunTaskDto {
  /** Required after an ambiguous run: "I checked the site and it was not submitted". */
  @IsOptional() @IsBoolean()
  checked?: boolean;
}
