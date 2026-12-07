import type { Plan } from './types';

/** What each plan allows per workspace. Enforced by the API; shown by the web app. `null` = unlimited. */
export interface PlanLimits {
  members: number | null;
  cvs: number | null;
  applicationsPerMonth: number | null;
  postsPerMonth: number | null;
  connections: number | null;
  savedSearches: number | null;
  agentRunsPerMonth: number | null;
  /** Applications the agent may submit on job sites per rolling 24 hours, after a human approved each one. */
  autoSubmitsPerDay: number | null;
  aiTailoring: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  FREE: { members: 3, cvs: 2, applicationsPerMonth: 20, postsPerMonth: 10, connections: 2, savedSearches: 1, agentRunsPerMonth: 4, autoSubmitsPerDay: 5, aiTailoring: false },
  PRO: { members: 25, cvs: null, applicationsPerMonth: null, postsPerMonth: null, connections: null, savedSearches: 20, agentRunsPerMonth: 120, autoSubmitsPerDay: 25, aiTailoring: true },
};

export type LimitKey = Exclude<keyof PlanLimits, 'aiTailoring'>;

/** True if one more item fits under the plan's limit. */
export function withinLimit(plan: Plan, key: LimitKey, current: number): boolean {
  const max = PLAN_LIMITS[plan][key];
  return max === null || current < max;
}

/**
 * Browser automation pacing on the user's own Upwork/Fiverr accounts, per connection per rolling 24 hours.
 * Kept separate from PlanLimits and deliberately low on every plan: these sites restrict automation.
 */
export interface MarketLimits { proposalsPerDay: number; gigUpdatesPerDay: number; searchesPerDay: number; profileUpdatesPerDay: number }

export const MARKET_LIMITS: Record<Plan, MarketLimits> = {
  FREE: { proposalsPerDay: 3, gigUpdatesPerDay: 1, searchesPerDay: 4, profileUpdatesPerDay: 1 },
  PRO: { proposalsPerDay: 10, gigUpdatesPerDay: 3, searchesPerDay: 12, profileUpdatesPerDay: 1 },
};
