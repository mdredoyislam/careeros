import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
}

export function timeAgo(iso: string | Date, now = Date.now()) {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

const ACTION_LABELS: Record<string, string> = {
  'user.registered': 'created the account',
  'user.login': 'signed in',
  'workspace.created': 'created the workspace',
  'workspace.updated': 'renamed the workspace',
  'member.invited': 'invited',
  'member.joined': 'joined the workspace',
  'member.role_changed': 'changed the role of a member',
  'member.removed': 'removed a member',
  'member.left': 'left the workspace',
  'member.invite_revoked': 'revoked an invitation',
  'admin.plan_changed': 'changed the plan',
  'admin.user_suspended': 'suspended',
  'admin.user_reactivated': 'reactivated',
};

export function describeAction(action: string, target?: string | null) {
  const label = ACTION_LABELS[action] ?? action;
  return ['member.invited', 'admin.user_suspended', 'admin.user_reactivated'].includes(action) && target ? `${label} ${target}` : label;
}
