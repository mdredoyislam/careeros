import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';

// UPWORK leads are written by the marketplace agent, not picked as a search source.
export const SOURCES = [
  'BDJOBS', 'LINKEDIN', 'FACEBOOK', 'X', 'REMOTIVE', 'ARBEITNOW', 'JOBICY', 'HIMALAYAS', 'REMOTEOK', 'GREENHOUSE', 'LEVER', 'ASHBY', 'WORKABLE', 'RSS', 'GMAIL_ALERTS', 'EMAIL_ALERTS',
] as const;
export const SCHEDULES = ['OFF', 'DAILY', 'WEEKLY'] as const;
export const LEAD_STATUSES = ['NEW', 'SAVED', 'DISMISSED', 'IMPORTED'] as const;
type Source = (typeof SOURCES)[number];
type Schedule = (typeof SCHEDULES)[number];

/** greenhouse|lever|ashby|workable:<slug> | rss:<http(s) url>. Tokens are path segments, so the charset is strict. */
export const BOARD_RE = /^(?:(?:greenhouse|lever|ashby|workable):[a-z0-9-]{1,64}|rss:https?:\/\/[^\s]{1,2000})$/i;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
// Chips arrive from a form: trim each and drop blanks so " react " and "" don't become keywords.
const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '') : value;

export class CreateSearchDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  name?: string;

  @Transform(trimEach) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(60, { each: true })
  keywords: string[];

  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(100)
  location?: string | null;

  @IsOptional() @IsBoolean()
  remoteOnly?: boolean;

  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(SOURCES, { each: true })
  sources: Source[];

  @IsOptional() @Transform(trimEach) @IsArray() @ArrayMaxSize(20) @IsString({ each: true })
  @Matches(BOARD_RE, { each: true, message: 'Each board must look like greenhouse:<token>, lever:<company>, ashby:<board>, workable:<account> or rss:https://…' })
  boards?: string[];

  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(40)
  cvId?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  minScore?: number;

  @IsOptional() @IsIn(SCHEDULES)
  schedule?: Schedule;

  @IsOptional() @IsBoolean()
  autoDraft?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10)
  maxDrafts?: number;

  /** After drafting, send each draft for approval. A human still approves every one. */
  @IsOptional() @IsBoolean()
  autoRequestApproval?: boolean;

  /** After a human approves, the agent fills in and submits the job site's form (supported ATS only). */
  @IsOptional() @IsBoolean()
  autoSubmit?: boolean;

  /** Below minScore, the agent saves a tailored CV version for the job (only reorders and rephrases CV facts) and drafts with it. */
  @IsOptional() @IsBoolean()
  autoTailor?: boolean;
}

/** Same rules as create, every field optional. */
export class UpdateSearchDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(100)
  name?: string;

  @IsOptional() @Transform(trimEach) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(60, { each: true })
  keywords?: string[];

  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(100)
  location?: string | null;

  @IsOptional() @IsBoolean()
  remoteOnly?: boolean;

  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(SOURCES, { each: true })
  sources?: Source[];

  @IsOptional() @Transform(trimEach) @IsArray() @ArrayMaxSize(20) @IsString({ each: true })
  @Matches(BOARD_RE, { each: true, message: 'Each board must look like greenhouse:<token>, lever:<company>, ashby:<board>, workable:<account> or rss:https://…' })
  boards?: string[];

  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(40)
  cvId?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  minScore?: number;

  @IsOptional() @IsIn(SCHEDULES)
  schedule?: Schedule;

  @IsOptional() @IsBoolean()
  autoDraft?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10)
  maxDrafts?: number;

  /** After drafting, send each draft for approval. A human still approves every one. */
  @IsOptional() @IsBoolean()
  autoRequestApproval?: boolean;

  /** After a human approves, the agent fills in and submits the job site's form (supported ATS only). */
  @IsOptional() @IsBoolean()
  autoSubmit?: boolean;

  /** Below minScore, the agent saves a tailored CV version for the job (only reorders and rephrases CV facts) and drafts with it. */
  @IsOptional() @IsBoolean()
  autoTailor?: boolean;
}

export class UpdateLeadDto {
  @IsIn(['SAVED', 'DISMISSED'])
  status: 'SAVED' | 'DISMISSED';
}
