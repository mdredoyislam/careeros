import { IsOptional, IsString, Matches } from 'class-validator';

export class StartOAuthDto {
  /** Re-authorise this existing connection instead of creating a new one. */
  @IsOptional() @IsString() @Matches(/^[a-z0-9]{10,40}$/i)
  connectionId?: string;
}
