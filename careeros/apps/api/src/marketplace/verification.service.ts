import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OAUTH_TOKENS, OAuthUnavailableError, type OAuthTokens } from '../oauth/tokens.contract';
import { gmailQuery, pickVerification, type GmailMessage } from './gmail-code';
import { NeedsUserError, type Site, type Verification } from './sites/common';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';

/** Gmail HTTP for verification codes, swapped in e2e tests. Never logs bodies: they carry tokens and codes. */
@Injectable()
export class MarketHttp {
  async getJson<T>(url: string, accessToken: string): Promise<{ status: number; json: T }> {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as T };
  }
}

export const codeWaitMs = () => Math.max(0, Number(process.env.MARKET_CODE_WAIT_MS ?? 120_000));
const POLL_MS = () => Math.max(50, Number(process.env.MARKET_CODE_POLL_MS ?? 5000));

@Injectable()
export class VerificationService {
  constructor(private prisma: PrismaService, @Inject(OAUTH_TOKENS) private tokens: OAuthTokens, private http: MarketHttp) {}

  /**
   * Polls the workspace's newest connected Gmail for the site's code or link sent after `since`, for up to ~2 minutes.
   * The result goes straight into the browser; it is never logged, stored or returned by the API.
   */
  async waitForCode(workspaceId: string, site: Site, since: Date): Promise<Verification> {
    const name = site === 'UPWORK' ? 'Upwork' : 'Fiverr';
    const gmail = await this.prisma.connection.findFirst({
      where: { workspaceId, platform: 'GMAIL', authType: 'OAUTH', status: 'CONNECTED' }, orderBy: { createdAt: 'desc' }, select: { id: true },
    });
    const noGmail = `${name} sent a verification code by email. Connect Gmail on the Profiles page, or enter the code in the browser window ("Open browser to fix").`;
    if (!gmail) throw new NeedsUserError(noGmail);
    let token: string;
    try {
      const access = await this.tokens.accessToken(workspaceId, gmail.id);
      if (!access.scopes.includes(GMAIL_READ)) throw new OAuthUnavailableError('no gmail scope');
      token = access.token;
    } catch (e) {
      if (e instanceof OAuthUnavailableError) throw new NeedsUserError(noGmail);
      throw e;
    }
    const deadline = Date.now() + codeWaitMs();
    const q = gmailQuery(site, since);
    do {
      const list = await this.http.getJson<{ messages?: { id: string }[] }>(`${API}?${new URLSearchParams({ q, maxResults: '5' })}`, token).catch(() => null);
      const ids = (list?.status === 200 ? list.json.messages ?? [] : []).map((m) => m.id).filter((id) => /^[\w-]+$/.test(id)).slice(0, 5);
      const msgs = await Promise.all(ids.map((id) => this.http.getJson<GmailMessage>(`${API}/${id}?format=full`, token).catch(() => null)));
      const v = pickVerification(msgs.flatMap((r) => (r?.status === 200 ? [r.json] : [])), site, since);
      if (v) return v;
      if (Date.now() + POLL_MS() > deadline) break;
      await new Promise((r) => setTimeout(r, POLL_MS()));
    } while (Date.now() < deadline);
    return null;
  }
}
