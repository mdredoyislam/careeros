import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const email = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

// Same rules as the web form (passwordIssues) — keep them in sync.
const StrongPassword = (): PropertyDecorator => (target, key) => {
  for (const d of [
    IsString(), MinLength(10), MaxLength(128),
    Matches(/[a-z]/, { message: 'password needs a lowercase letter' }),
    Matches(/[A-Z]/, { message: 'password needs an uppercase letter' }),
    Matches(/\d/, { message: 'password needs a number' }),
  ]) d(target, key);
};

export class RegisterDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(80)
  name: string;

  @Transform(email) @IsEmail() @MaxLength(254)
  email: string;

  @StrongPassword()
  password: string;

  @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(60)
  workspaceName?: string;
}

export class LoginDto {
  @Transform(email) @IsEmail() @MaxLength(254)
  email: string;

  @IsString() @MaxLength(128)
  password: string;
}

export class TokenDto {
  @IsString() @MinLength(20) @MaxLength(200)
  token: string;
}

export class ForgotPasswordDto {
  @Transform(email) @IsEmail() @MaxLength(254)
  email: string;
}

export class ResetPasswordDto extends TokenDto {
  @StrongPassword()
  password: string;
}
