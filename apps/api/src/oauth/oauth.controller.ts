import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ACCESS_COOKIE } from '../auth/tokens.service';
import { CurrentUser, CurrentWorkspace, Public, RequirePermission, type AuthUser, type WorkspaceCtx } from '../common/decorators';
import { StartOAuthDto } from './dto';
import { OAuthService } from './oauth.service';
import { isProvider, type ProviderSlug } from './providers';

const provider = (p: string): ProviderSlug => {
  if (!isProvider(p)) throw new NotFoundException('Unknown sign-in provider');
  return p;
};
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

@Controller()
export class OAuthController {
  constructor(private svc: OAuthService) {}

  /** Signed-in users only (global guard); booleans, never client ids or secrets. */
  @Get('oauth/providers')
  providers() { return this.svc.providers(); }

  @RequirePermission('connections.manage')
  @HttpCode(200)
  @Post('workspaces/:workspaceId/oauth/:provider/start')
  start(@CurrentUser() u: AuthUser, @CurrentWorkspace() w: WorkspaceCtx, @Param('provider') p: string, @Body() dto: StartOAuthDto) {
    return this.svc.start(u.id, w.id, provider(p), dto.connectionId);
  }

  /**
   * Provider redirects the browser here. Public so the guard doesn't 401 a top-level navigation;
   * the service re-checks the cookie against the user who started the flow. Always 302s to APP_URL.
   */
  @Public()
  @Get('oauth/:provider/callback')
  async callback(@Param('provider') p: string, @Query() q: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const url = await this.svc.callback(provider(p), { code: str(q.code), state: str(q.state), error: str(q.error) }, req.cookies?.[ACCESS_COOKIE]);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer'); // the code and state stay out of the next page's Referer
    res.redirect(302, url);
  }
}
