import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { looksLikeFiverrProfile, looksLikeGigUrl, pollMs, sessionAction, skillDiff, taskActions, taskTarget, wordDiff, type MarketConnection, type MarketTask } from '@/components/marketplace/model';
import { ProfileDiff } from '@/components/marketplace/profile-section';
import { AccountCard, TaskRow, TaskStatusBadge, TosWarning } from '@/components/marketplace/parts';

vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const task = (o: Partial<MarketTask> = {}): MarketTask => ({
  id: 't1', kind: 'UPWORK_PROPOSAL', status: 'DRAFT', title: 'React dashboard', error: null, leadId: 'l1', connectionId: 'c1',
  payload: { jobUrl: 'https://www.upwork.com/jobs/~021', coverLetter: 'Hi', rate: null, answers: [] },
  connection: { id: 'c1', label: 'My Upwork', platform: 'UPWORK' }, createdBy: { id: 'u', name: 'Rina' }, approvedBy: null, approvedAt: null,
  startedAt: null, finishedAt: null, createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z',
  result: { url: null, alreadySubmitted: false, note: null, ambiguous: false, hasScreenshot: false }, ...o,
});
const conn = (o: Partial<MarketConnection> = {}): MarketConnection => ({
  id: 'c1', platform: 'UPWORK', label: 'My Upwork', username: 'r***@mail.test', hasSecret: true, status: 'CONNECTED', lastCheckedAt: null,
  session: null, browserJob: null, usage: { proposals: { used: 2, limit: 10 }, searches: { used: 0, limit: 12 } }, ...o,
});
const approved = { id: 'a', name: 'Admin' };

describe('marketplace rules (mirror of the API)', () => {
  it('members draft and request but never approve', () => {
    expect(taskActions(task(), 'MEMBER')).toEqual(['edit', 'request', 'cancel']);
    expect(taskActions(task({ status: 'PENDING_APPROVAL' }), 'MEMBER')).toEqual(['edit', 'cancel']);
    expect(taskActions(task({ status: 'PENDING_APPROVAL' }), 'ADMIN')).toEqual(['edit', 'approve', 'decline', 'cancel']);
    expect(taskActions(task({ status: 'PENDING_APPROVAL' }), 'VIEWER')).toEqual([]);
  });

  it('Run only appears for approved tasks, and never once DONE or RUNNING', () => {
    expect(taskActions(task(), 'OWNER')).not.toContain('run');
    expect(taskActions(task({ status: 'APPROVED', approvedBy: approved }), 'MEMBER')).toContain('run');
    expect(taskActions(task({ status: 'NEEDS_USER', approvedBy: approved }), 'MEMBER')).toContain('run');
    expect(taskActions(task({ status: 'NEEDS_USER', approvedBy: null }), 'OWNER')).not.toContain('run');
    expect(taskActions(task({ status: 'DONE', approvedBy: approved }), 'OWNER')).toEqual([]);
    expect(taskActions(task({ status: 'RUNNING', approvedBy: approved }), 'OWNER')).toEqual([]);
  });

  it('session button and gig links', () => {
    expect(sessionAction({ session: null, status: 'CONNECTED' })).toEqual({ label: 'Connect via browser', mode: 'login' });
    expect(sessionAction({ session: { savedAt: '', lastUsedAt: null }, status: 'NEEDS_ATTENTION' })).toEqual({ label: 'Open browser to fix', mode: 'fix' });
    expect(looksLikeGigUrl('https://www.fiverr.com/rina/react-gig')).toBe(true);
    expect(looksLikeGigUrl('https://fiverr.com.evil.example/a/b')).toBe(false);
    expect(looksLikeGigUrl('http://www.fiverr.com/a/b')).toBe(false);
  });

  it('polls only while something is in flight', () => {
    expect(pollMs([task()], [conn()], false)).toBe(0);
    expect(pollMs([task({ status: 'RUNNING' })], [], false)).toBe(2500);
    expect(pollMs([], [conn({ browserJob: { id: '1', mode: 'login' } })], false)).toBe(2500);
    expect(pollMs([], [], true)).toBe(2500);
  });
});

describe('marketplace components', () => {
  it('always shows the terms-of-service risk warning', () => {
    render(<TosWarning />);
    expect(screen.getByTestId('tos-warning')).toHaveTextContent(/terms restrict automated use/);
    expect(screen.getByTestId('tos-warning')).toHaveTextContent(/may flag or restrict your account/);
  });

  it('account card: connect, fix and forget, admin only', () => {
    const onBrowser = vi.fn();
    const onForget = vi.fn();
    const { rerender } = render(<ul><AccountCard c={conn()} canManage busy={false} onBrowser={onBrowser} onForget={onForget} /></ul>);
    expect(screen.getByText('Not signed in')).toBeInTheDocument();
    expect(screen.getByText('Proposals 2/10 today')).toBeInTheDocument();
    screen.getByRole('button', { name: /Connect via browser/ }).click();
    expect(onBrowser).toHaveBeenCalledWith('login');
    expect(screen.queryByRole('button', { name: /Forget session/ })).toBeNull();

    rerender(<ul><AccountCard c={conn({ session: { savedAt: '2026-12-06T10:00:00Z', lastUsedAt: '2026-12-06T10:00:00Z' } })} canManage busy={false} onBrowser={onBrowser} onForget={onForget} /></ul>);
    expect(screen.getByText('Signed in')).toBeInTheDocument();
    screen.getByRole('button', { name: /Open browser to fix/ }).click();
    expect(onBrowser).toHaveBeenLastCalledWith('fix');
    screen.getByRole('button', { name: /Forget session/ }).click();
    expect(onForget).toHaveBeenCalled();

    rerender(<ul><AccountCard c={conn({ browserJob: { id: 'j', mode: 'login' } })} canManage={false} busy={false} onBrowser={onBrowser} onForget={onForget} /></ul>);
    expect(screen.getByRole('status')).toHaveTextContent(/Chrome window is open/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('task row shows the needs-user message, screenshot and fix button', () => {
    const onAction = vi.fn();
    const onFix = vi.fn();
    render(<ul><TaskRow
      t={task({ status: 'NEEDS_USER', approvedBy: approved, error: 'The site is showing a CAPTCHA.', result: { url: null, alreadySubmitted: false, note: null, ambiguous: false, hasScreenshot: true } })}
      role="ADMIN" busy={false} onAction={onAction} onFix={onFix} screenshotUrl="/api/x/screenshot"
    /></ul>);
    const row = screen.getByTestId('task-t1');
    expect(within(row).getByTestId('task-status')).toHaveTextContent('Needs you');
    expect(within(row).getByTestId('task-message')).toHaveTextContent('CAPTCHA');
    expect(within(row).getByRole('link', { name: 'Screenshot' })).toHaveAttribute('href', '/api/x/screenshot');
    within(row).getByRole('button', { name: /Open browser to fix/ }).click();
    expect(onFix).toHaveBeenCalled();
    within(row).getByRole('button', { name: 'Retry' }).click();
    expect(onAction).toHaveBeenCalledWith('run');
  });

  it('done row links the proposal only over https; status badge labels', () => {
    render(<ul><TaskRow t={task({ status: 'DONE', approvedBy: approved, result: { url: 'javascript:alert(1)', alreadySubmitted: false, note: null, ambiguous: false, hasScreenshot: false } })} role="OWNER" busy={false} onAction={() => {}} onFix={() => {}} screenshotUrl="" /></ul>);
    expect(screen.getByText(/Submitted\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /View/ })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    render(<TaskStatusBadge status="PENDING_APPROVAL" />);
    expect(screen.getAllByTestId('task-status').at(-1)).toHaveTextContent('Awaiting approval');
  });
});

describe('profile updates', () => {
  it('word diff marks removed and added words and rebuilds both texts', () => {
    const d = wordDiff('React developer for hire', 'Frontend Engineer for React teams');
    const join = (k: 'add' | 'del') => d.filter((p) => p.kind !== k).map((p) => p.text).join('');
    expect(join('add')).toBe('React developer for hire');
    expect(join('del')).toBe('Frontend Engineer for React teams');
    expect(d.some((p) => p.kind === 'same' && /for/.test(p.text))).toBe(true);
    expect(wordDiff('', 'New')).toEqual([{ kind: 'add', text: 'New' }]);
    expect(wordDiff('same text', 'same text')).toEqual([{ kind: 'same', text: 'same text' }]);
  });

  it('skill diff is case-insensitive', () => {
    expect(skillDiff(['react', 'Vue'], ['React', 'TypeScript'])).toEqual({ kept: ['React'], added: ['TypeScript'], removed: ['Vue'] });
  });

  it('profile tasks link to the profile page; Fiverr profile links are checked', () => {
    expect(taskTarget(task({ kind: 'UPWORK_PROFILE_UPDATE', payload: { profileUrl: null, title: 'x', overview: null, skills: null, hourlyRate: null } }))).toBe('https://www.upwork.com/freelancers/settings/profile');
    expect(taskTarget(task({ kind: 'FIVERR_PROFILE_UPDATE', payload: { profileUrl: 'https://www.fiverr.com/rina', description: 'x', skills: null } }))).toBe('https://www.fiverr.com/rina');
    expect(looksLikeFiverrProfile('https://www.fiverr.com/rina_dev')).toBe(true);
    expect(looksLikeFiverrProfile('https://www.fiverr.com/rina_dev/gig')).toBe(false);
    expect(looksLikeFiverrProfile('https://fiverr.com.evil.example/rina')).toBe(false);
  });

  it('preview shows before/after per field and only the fields being changed', () => {
    render(<ProfileDiff site="UPWORK" before={{ title: 'React dev', skills: ['React', 'Vue'] }} after={{ title: 'Frontend Engineer', overview: 'I build React apps.', skills: ['React', 'TypeScript'], hourlyRate: null }} />);
    const title = screen.getByTestId('diff-title');
    expect(within(title).getByText(/React dev/, { selector: 'del' })).toBeInTheDocument();
    expect(within(title).getByText(/Frontend Engineer/, { selector: 'ins' })).toBeInTheDocument();
    expect(within(screen.getByTestId('diff-overview')).getByText(/paste your current text/)).toBeInTheDocument();
    expect(screen.queryByTestId('diff-hourly-rate')).toBeNull();
    const skills = within(screen.getByTestId('diff-skills'));
    expect(skills.getByText('+ TypeScript')).toBeInTheDocument();
    expect(skills.getByText('− Vue')).toBeInTheDocument();
  });

  it('profile tasks show the right kind label and site link in the task list', () => {
    render(<ul><TaskRow t={task({ kind: 'FIVERR_PROFILE_UPDATE', title: 'Fiverr profile: about, skills', payload: { profileUrl: 'https://www.fiverr.com/rina', description: 'x', skills: ['React'] }, status: 'DONE', approvedBy: approved })} role="OWNER" busy={false} onAction={() => {}} onFix={() => {}} screenshotUrl="" /></ul>);
    expect(screen.getByText(/Fiverr profile update/)).toBeInTheDocument();
    expect(screen.getByText(/Saved on the site\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open on Fiverr/ })).toHaveAttribute('href', 'https://www.fiverr.com/rina');
  });
});
