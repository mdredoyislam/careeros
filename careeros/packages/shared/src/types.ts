import type { Role } from './rbac';

export type Plan = 'FREE' | 'PRO';
export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  status: UserStatus;
  emailVerified: boolean;
  createdAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  role: Role;
}

export interface MeResponse {
  user: PublicUser;
  workspaces: WorkspaceSummary[];
}

export interface MemberRow {
  id: string;
  role: Role;
  joinedAt: string;
  user: { id: string; email: string; name: string };
}

export interface AuditRow {
  id: string;
  action: string;
  target: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}

export interface AdminStats {
  users: number;
  activeUsers: number;
  suspendedUsers: number;
  workspaces: number;
  proWorkspaces: number;
  signupsLast7d: number;
  signupsByDay: { date: string; count: number }[];
  /** Added with the bKash flow and the autopilot; older APIs omit them. */
  pendingPayments?: number;
  revenueBdt?: number;
  applications?: { total: number; last30d: number; submittedByAgent: number };
  agentRunsLast30d?: number;
  leadsBySource?: { source: string; count: number }[];
}
