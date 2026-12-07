import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

// Auth cookies are SameSite=Lax. On top of that, every state-changing request must carry a custom
// header, which a cross-site form or <img> cannot send without first passing CORS.
export const CSRF_EXEMPT = new Set(['/api/billing/stripe/webhook']);

@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    // Stripe can't send our header; that route authenticates by verifying Stripe's signature over the raw body.
    if (req.method === 'POST' && CSRF_EXEMPT.has(req.originalUrl.split('?')[0])) return next();
    if (req.headers['x-requested-with'] !== 'careeros') throw new ForbiddenException('Missing X-Requested-With header');
    next();
  }
}
