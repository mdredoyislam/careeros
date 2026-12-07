// Contract for job discovery sources. Adapters are pure over an injected HTTP client so tests use fixtures.
import type { DiscoverySource } from '@prisma/client';

export interface SearchQuery {
  keywords: string[];
  location?: string | null;
  remoteOnly: boolean;
  /** Source-specific targets, e.g. "greenhouse:acme", "lever:acme", "rss:https://…". */
  boards: string[];
}

/** One job as a source reports it, before scoring and storage. */
export interface RawLead {
  source: DiscoverySource;
  /** Stable per source: dedupes re-runs via @@unique([workspaceId, source, externalId]). */
  externalId: string;
  url: string | null;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  /** Plain text, at most ~4000 chars. */
  snippet: string;
  postedAt: Date | null;
  /** The posting takes CVs by email (bdjobs "Send your CV to …"). */
  applyEmail?: string | null;
}

export interface SourceContext {
  workspaceId: string;
  /** For sources that need a signed-in account (Gmail alerts). */
  connectionId?: string;
  /** The workspace's connected mailbox (IMAP app password), for EMAIL_ALERTS. */
  mailboxId?: string;
}

export interface SourceAdapter {
  source: DiscoverySource;
  fetch(q: SearchQuery, ctx: SourceContext): Promise<RawLead[]>;
}

/** Provided by the OAuth module (Gmail job-alert emails). Inject with @Optional(): absent until Google is set up. */
export const GMAIL_ALERTS_SOURCE = Symbol('GMAIL_ALERTS_SOURCE');

/** Job-alert emails from a mailbox connected with an app password (IMAP). Provided by the mailbox module. */
export const EMAIL_ALERTS_SOURCE = Symbol('EMAIL_ALERTS_SOURCE');
/** Tests swap the LinkedIn / Facebook / X web-search adapters for fakes: (source) => adapter. */
export const SOCIAL_SEARCH = Symbol('SOCIAL_SEARCH');
