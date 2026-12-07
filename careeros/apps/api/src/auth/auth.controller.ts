import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser, Public, type AuthUser } from '../common/decorators';
import { AuthService } from './auth.service';
import { ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto, TokenDto } from './dto';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './tokens.service';

/**
 * Strict per-IP limit for an auth route. RATE_LIMIT_SCALE (default 1) multiplies it — only the e2e suite raises it,
 * since it signs up many users from one address.
 */
const perMinute = (n: number) => ({ default: { limit: () => n * Number(process.env.RATE_LIMIT_SCALE || 1), ttl: 60_000 } });

const meta = (req: Request) => ({ userAgent: req.headers['user-agent']?.slice(0, 255), ip: req.ip });

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Throttle(perMinute(10))
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens, userId } = await this.auth.register(dto, meta(req));
    this.auth.setCookies(res, tokens);
    return this.auth.me(userId);
  }

  @Public()
  @Throttle(perMinute(10))
  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens, userId } = await this.auth.login(dto, meta(req));
    this.auth.setCookies(res, tokens);
    return this.auth.me(userId);
  }

  @Public()
  @Throttle(perMinute(30))
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('No session');
    try {
      const tokens = await this.auth.refresh(token, meta(req));
      this.auth.setCookies(res, tokens);
      return { ok: true };
    } catch (e) {
      this.auth.clearCookies(res);
      throw e;
    }
  }

  @Public()
  @HttpCode(200)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE], req.cookies?.[ACCESS_COOKIE]);
    this.auth.clearCookies(res);
    return { ok: true };
  }

  @Public()
  @Throttle(perMinute(10))
  @HttpCode(200)
  @Post('verify-email')
  async verifyEmail(@Body() dto: TokenDto) {
    await this.auth.verifyEmail(dto.token);
    return { ok: true };
  }

  @Throttle(perMinute(3))
  @HttpCode(202)
  @Post('verify-email/resend')
  async resend(@CurrentUser() user: AuthUser) {
    await this.auth.resendVerification(user.id);
    return { ok: true };
  }

  @Public()
  @Throttle(perMinute(5))
  @HttpCode(202)
  @Post('forgot-password')
  async forgot(@Body() dto: ForgotPasswordDto) {
    await this.auth.forgotPassword(dto.email);
    return { ok: true };
  }

  @Public()
  @Throttle(perMinute(10))
  @HttpCode(200)
  @Post('reset-password')
  async reset(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response) {
    await this.auth.resetPassword(dto.token, dto.password);
    this.auth.clearCookies(res);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }
}
