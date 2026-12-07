import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SignupsChart } from '@/components/signups-chart';
import { StatCard } from '@/components/stat-card';
import { Users } from 'lucide-react';
import { passwordIssues, safeNext } from '@/components/auth-form';
import { describeAction, initials, timeAgo } from '@/lib/utils';

describe('safeNext', () => {
  it('allows same-site paths only', () => {
    expect(safeNext('/w/abc/members')).toBe('/w/abc/members');
    expect(safeNext(null)).toBe('/dashboard');
    expect(safeNext('https://evil.test')).toBe('/dashboard');
    expect(safeNext('//evil.test')).toBe('/dashboard');
    expect(safeNext('/\\evil.test')).toBe('/dashboard');
  });
});

describe('passwordIssues mirrors the API rules', () => {
  it('lists every unmet rule', () => {
    expect(passwordIssues('short')).toEqual(['10+ characters', 'an uppercase letter', 'a number']);
    expect(passwordIssues('Str0ng-Passw0rd')).toEqual([]);
  });
});

describe('utils', () => {
  it('initials', () => {
    expect(initials('Ayesha Rahman')).toBe('AR');
    expect(initials('  ')).toBe('?');
  });
  it('timeAgo', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    expect(timeAgo('2026-12-06T11:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-06T09:00:00Z', now)).toBe('3h ago');
    expect(timeAgo('2026-12-01T12:00:00Z', now)).toBe('5d ago');
  });
  it('describeAction', () => {
    expect(describeAction('member.invited', 'a@b.c')).toBe('invited a@b.c');
    expect(describeAction('member.left')).toBe('left the workspace');
    expect(describeAction('custom.thing')).toBe('custom.thing');
  });
});

describe('StatCard', () => {
  it('formats the value and shows a skeleton while loading', () => {
    const { rerender, container } = render(<StatCard label="Users" value={1234} icon={Users} />);
    expect(screen.getByText('1,234')).toBeInTheDocument();
    rerender(<StatCard label="Users" icon={Users} loading />);
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
  });
});

describe('SignupsChart', () => {
  const data = [
    { date: '2026-12-01', count: 0 },
    { date: '2026-12-02', count: 3 },
    { date: '2026-12-03', count: 1 },
  ];
  it('labels each day for assistive tech and shows a tooltip on hover', () => {
    render(<SignupsChart data={data} />);
    expect(screen.getByRole('figure', { name: /4 total/ })).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText(/2 Dec: 3 signups/));
    expect(screen.getByRole('tooltip')).toHaveTextContent('3 signups');
  });
  it('offers an exact-number table view', () => {
    render(<SignupsChart data={data} />);
    fireEvent.click(screen.getByRole('button', { name: 'table' }));
    expect(screen.getAllByRole('row')).toHaveLength(4);
  });
});
