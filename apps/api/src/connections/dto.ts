import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PLATFORMS, type Platform } from './platforms';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateConnectionDto {
  @IsIn(PLATFORMS)
  platform: Platform;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60)
  label: string;

  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(254)
  username?: string;

  @IsOptional() @IsString() @MinLength(1) @MaxLength(512)
  secret?: string;
}

export class UpdateConnectionDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(60)
  label?: string;

  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(254)
  username?: string;

  @IsOptional() @IsBoolean()
  disabled?: boolean;
}

export class RotateSecretDto {
  @IsString() @MinLength(1) @MaxLength(512)
  secret: string;
}
