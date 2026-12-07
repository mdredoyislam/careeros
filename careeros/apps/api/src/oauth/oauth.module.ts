import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GMAIL_ALERTS_SOURCE } from '../discovery/sources/types';
import { GmailAlertsSource } from '../discovery/sources/gmail-alerts';
import { OAuthController } from './oauth.controller';
import { OAuthHttp } from './oauth-http';
import { OAuthService } from './oauth.service';
import { OAuthTokensService } from './oauth-tokens.service';
import { REFRESH_LOCK, RedisRefreshLockProvider } from './refresh-lock';
import { OAUTH_TOKENS } from './tokens.contract';

/** Owns OAuth sign-in and tokens. Global so publishers, discovery and connections inject OAUTH_TOKENS / OAuthService directly. */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [OAuthController],
  providers: [
    OAuthHttp, OAuthService, OAuthTokensService,
    { provide: REFRESH_LOCK, useClass: RedisRefreshLockProvider },
    { provide: OAUTH_TOKENS, useExisting: OAuthTokensService },
    { provide: GMAIL_ALERTS_SOURCE, useClass: GmailAlertsSource },
  ],
  exports: [OAUTH_TOKENS, OAuthService, GMAIL_ALERTS_SOURCE],
})
export class OAuthModule {}
