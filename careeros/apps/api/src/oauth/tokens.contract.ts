// Contract between the OAuth module (owner of tokens) and its consumers (publisher, Gmail discovery).
// Consumers inject OAUTH_TOKENS and never read Connection.oauthEnc themselves.
export const OAUTH_TOKENS = Symbol('OAUTH_TOKENS');

export type OAuthProviderName = 'GOOGLE' | 'LINKEDIN' | 'X' | 'FACEBOOK';

export interface OAuthAccess {
  token: string;
  provider: OAuthProviderName;
  /** Provider's account id (Google sub, LinkedIn person id, X user id, Facebook Page id). */
  externalId: string | null;
  scopes: string[];
}

export interface OAuthTokens {
  /**
   * A valid access token for a CONNECTED OAuth connection in this workspace, refreshed if it is about to expire.
   * Throws OAuthUnavailableError when the connection is missing, not OAuth, disabled, revoked or not configured.
   */
  accessToken(workspaceId: string, connectionId: string): Promise<OAuthAccess>;
  /**
   * The provider rejected a token we handed out (e.g. a Facebook Page token invalidated by a password change):
   * mark the connection NEEDS_ATTENTION so a human reconnects it. Optional so simple fakes can skip it.
   */
  invalidate?(workspaceId: string, connectionId: string): Promise<void>;
}

export class OAuthUnavailableError extends Error {}
