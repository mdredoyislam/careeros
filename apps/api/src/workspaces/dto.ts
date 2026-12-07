import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ROLES, type Role } from '@careeros/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateWorkspaceDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(60)
  name: string;
}

export class UpdateWorkspaceDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(60)
  name?: string;
}

export class InviteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() @MaxLength(254)
  email: string;

  @IsIn(ROLES)
  role: Role;
}

export class UpdateRoleDto {
  @IsIn(ROLES)
  role: Role;
}

export class AcceptInviteDto {
  @IsString() @MinLength(20) @MaxLength(100)
  token: string;
}
