import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectDialog } from '@/components/connections/connect-dialog';
import { PlanComparison } from '@/components/connections/plan-comparison';
import { PlatformCard } from '@/components/connections/platform-card';
import { usedFraction, type Connection, type Usage } from '@/components/connections/platforms';
import { UsageMeters } from '@/components/connections/usage-meters';

const conn: Connection = {
  id: 'c1', platform: 'LINKEDIN', label: 'Main LinkedIn', username: 'ri***s', hasSecret: true, status: 'CONNECTED',
  lastCheckedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
};
const noop = () => undefined;

describe('usedFraction', () => {
  it('clamps and treats unlimited or unknown as null', () => {
    expect(usedFraction(1, 2)).toBe(0.5);
    expect(usedFraction(5, 2)).toBe(1);
    expect(usedFraction(3, null)).toBeNull();
    expect(usedFraction(null, 2)).toBeNull();
  });
});

describe('PlatformCard', () => {
  it('shows status and hides actions from non-managers', () => {
    const { rerender } = render(<PlatformCard platform="LINKEDIN" connections={[conn]} canManage={false} onConnect={noop} onRotate={noop} onCheck={noop} onDisconnect={noop} />);
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/password saved/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
    rerender(<PlatformCard platform="UPWORK" connections={[]} canManage onConnect={noop} onRotate={noop} onCheck={noop} onDisconnect={noop} />);
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Upwork' })).toBeInTheDocument();
  });
});

describe('ConnectDialog', () => {
  it('uses an empty password input', () => {
    render(<ConnectDialog mode={{ kind: 'create', platform: 'FIVERR' }} workspaceId="w" onOpenChange={noop} onDone={noop} />);
    const secret = screen.getByLabelText('Password') as HTMLInputElement;
    expect(secret.type).toBe('password');
    expect(secret.value).toBe('');
  });

  it('never asks for a Gmail password', () => {
    render(<ConnectDialog mode={{ kind: 'create', platform: 'GMAIL' }} workspaceId="w" onOpenChange={noop} onDone={noop} />);
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByText(/OAuth/)).toBeInTheDocument();
  });

  it('rotating does not prefill the secret', () => {
    render(<ConnectDialog mode={{ kind: 'rotate', connection: conn }} workspaceId="w" onOpenChange={noop} onDone={noop} />);
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
  });
});

describe('PlanComparison', () => {
  it('is built from PLAN_LIMITS and marks the current plan', () => {
    render(<PlanComparison current="FREE" />);
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getAllByText('Unlimited').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Not included')).toBeInTheDocument();
  });
});

describe('UsageMeters', () => {
  const data: Usage = {
    plan: 'FREE',
    limits: { members: 3, cvs: 2, applicationsPerMonth: 20, postsPerMonth: 10, connections: 2, savedSearches: 1, agentRunsPerMonth: 4, autoSubmitsPerDay: 5, aiTailoring: false },
    usage: { members: 1, cvs: null, applicationsPerMonth: 4, postsPerMonth: 0, connections: 2 },
  };
  it('labels each meter and flags a reached limit', () => {
    render(<UsageMeters data={data} />);
    expect(screen.getByRole('meter', { name: 'Connected profiles' })).toHaveAttribute('aria-valuetext', '2 of 2');
    expect(screen.getByText('Limit reached')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'CVs' })).toHaveAttribute('aria-valuetext', 'Not available yet');
  });
  it('offers an exact-number table', () => {
    render(<UsageMeters data={data} />);
    fireEvent.click(screen.getByRole('button', { name: 'table' }));
    expect(screen.getAllByRole('row')).toHaveLength(6);
  });
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
