import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';
import { PLATFORMS, type Platform } from './platform';
import { TONES, type Tone } from './drafts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimAll = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '') : value);

export class DraftDto {
  @IsIn(PLATFORMS)
  platform: Platform;

  @Transform(trim) @IsString() @MinLength(3) @MaxLength(300)
  topic: string;

  @IsIn(TONES)
  tone: Tone;

  @IsOptional() @Transform(trimAll) @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(300, { each: true })
  facts?: string[];
}

export class CreatePostDto {
  @IsIn(PLATFORMS)
  platform: Platform;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(63206)
  body: string;

  @IsOptional() @Transform(trimAll) @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(60, { each: true })
  hashtags?: string[];

  @IsOptional() @IsIn(['ai', 'rules', 'manual'])
  source?: 'ai' | 'rules' | 'manual';
}

export class UpdatePostDto {
  @IsOptional() @IsIn(PLATFORMS)
  platform?: Platform;

  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(63206)
  body?: string;

  @IsOptional() @Transform(trimAll) @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(60, { each: true })
  hashtags?: string[];
}

export class NoteDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  note?: string;
}

export class ScheduleDto {
  @IsISO8601({ strict: true })
  scheduledFor: string;

  /** Approver-only opt-in: post through the LinkedIn, X or Facebook Page API at the scheduled time instead of a reminder. */
  @IsOptional() @IsBoolean()
  autoPublish?: boolean;

  @IsOptional() @IsString() @MaxLength(40)
  connectionId?: string;
}

export class MarkPublishedDto {
  @IsOptional() @Transform(trim) @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(2000)
  externalUrl?: string;
}
