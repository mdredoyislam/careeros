import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { isActive, pollInterval, runsThisMonth, timelineSteps, type AgentStep, type SavedSearch } from '@/components/agent/model';
import { RunsMeter, RunStatusBadge, StepTimeline } from '@/components/agent/run-parts';
import { SearchCard } from '@/components/agent/search-card';
import { PostDialog } from '@/components/content/post-dialog';
import { canAutoPublish, canDo, linkedInOAuthConnections, publishConnections, safeHttps, type Post } from '@/components/content/rules';

vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const step = (idx: number, kind: string, status: AgentStep['status'], message = `${kind} message`): AgentStep => ({ id: `s${idx}`, idx, kind, status, message, createdAt: '2026-12-06T10:00:00Z' });
const search = (o: Partial<SavedSearch> = {}): SavedSearch => ({
  id: 's1', name: 'Frontend roles', keywords: ['react', 'typescript'], location: 'Dhaka', remoteOnly: true, sources: ['REMOTIVE'],
  cvId: 'cv1', minScore: 60, schedule: 'DAILY', autoDraft: true, maxDrafts: 3, lastRunAt: null, ...o,
});

describe('agent model', () => {
  it('polls only while a run is queued or running', () => {
    expect(pollInterval('QUEUED')).toBe(2000);
    expect(pollInterval('RUNNING')).toBe(2000);
    for (const s of ['NEEDS_REVIEW', 'DONE', 'FAILED', 'CANCELLED'] as const) expect(pollInterval(s)).toBe(0);
    expect(pollInterval(undefined)).toBe(0);
    expect(isActive('RUNNING')).toBe(true);
  });

  it('builds the full step plan, marking the next step current while running', () => {
    const t = timelineSteps([step(0, 'discover', 'ok')], 'RUNNING');
    expect(t.map((s) => `${s.kind}:${s.state}`)).toEqual(['discover:ok', 'shortlist:current', 'draft:pending', 'notify:pending']);
    const done = timelineSteps([step(0, 'discover', 'ok'), step(1, 'shortlist', 'ok'), step(2, 'draft', 'skipped'), step(3, 'notify', 'ok')], 'DONE');
    expect(done.map((s) => s.state)).toEqual(['ok', 'ok', 'skipped', 'ok']);
    // A cancelled run shows what's left as pending, never "current".
    expect(timelineSteps([step(0, 'discover', 'ok')], 'CANCELLED').some((s) => s.state === 'current')).toBe(false);
  });

  it('counts runs in the current UTC month', () => {
    const now = new Date('2026-12-06T10:00:00Z');
    expect(runsThisMonth([{ createdAt: '2026-12-01T00:00:00Z' }, { createdAt: '2026-11-30T23:59:59Z' }, { createdAt: '2026-12-05T00:00:00Z' }], now)).toBe(2);
  });
});

describe('agent components', () => {
  it('renders the vertical step timeline with messages', () => {
    render(<StepTimeline steps={[step(0, 'discover', 'ok', 'Found 3 jobs, 3 new'), step(1, 'shortlist', 'ok', 'Shortlisted 2 leads')]} status="RUNNING" />);
    const items = within(screen.getByRole('list', { name: 'Agent steps' })).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Search job boards');
    expect(items[0]).toHaveTextContent('Found 3 jobs, 3 new');
    expect(items[2]).toHaveAttribute('data-state', 'current');
    expect(items[2]).toHaveTextContent('Working on it');
  });

  it('shows a status badge and a monthly meter that flags the limit', () => {
    render(<RunStatusBadge status="NEEDS_REVIEW" />);
    expect(screen.getByTestId('run-status')).toHaveTextContent('Needs review');
    const { rerender } = render(<RunsMeter used={2} limit={4} />);
    expect(screen.getByTestId('runs-meter-text')).toHaveTextContent('2 / 4');
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '2');
    rerender(<RunsMeter used={4} limit={4} />);
    expect(screen.getByText(/Monthly limit reached/)).toBeInTheDocument();
  });

  it('search card shows the schedule and a Run button only for writers', () => {
    const onRun = vi.fn();
    const { rerender } = render(<SearchCard search={search()} canRun busy={false} active={false} onRun={onRun} />);
    expect(screen.getByText(/Auto · Daily/)).toBeInTheDocument();
    expect(screen.getByText('Drafts up to 3')).toBeInTheDocument();
    screen.getByRole('button', { name: /Run agent/ }).click();
    expect(onRun).toHaveBeenCalled();
    rerender(<SearchCard search={search({ autoDraft: false, schedule: 'OFF' })} canRun={false} busy={false} active={false} onRun={onRun} />);
    expect(screen.getByText('Manual only')).toBeInTheDocument();
    expect(screen.getByText('Finds leads only')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<SearchCard search={search()} canRun busy={false} active onRun={onRun} />);
    expect(screen.getByRole('button', { name: /Running/ })).toBeDisabled();
  });
});

describe('publishing UI', () => {
  it('mirrors the API rules', () => {
    expect(canAutoPublish('LINKEDIN')).toBe(true);
    expect(canAutoPublish('X')).toBe(true);
    expect(canAutoPublish('FACEBOOK')).toBe(true);
    expect(canDo('MEMBER', 'READY', 'markPublished')).toBe(true);
    expect(canDo('MEMBER', 'SCHEDULED', 'markPublished')).toBe(false);
    expect(canDo('VIEWER', 'READY', 'markPublished')).toBe(false);
    expect(safeHttps('https://www.linkedin.com/x')).toBeTruthy();
    expect(safeHttps('http://x.test')).toBeUndefined();
    expect(safeHttps('javascript:alert(1)')).toBeUndefined();
    const cs = linkedInOAuthConnections([
      { id: 'a', platform: 'LINKEDIN', label: 'Ok', status: 'CONNECTED', authType: 'OAUTH', scopes: ['w_member_social'] },
      { id: 'b', platform: 'LINKEDIN', label: 'Pw', status: 'CONNECTED', authType: 'PASSWORD' },
      { id: 'c', platform: 'LINKEDIN', label: 'Scope', status: 'CONNECTED', authType: 'OAUTH', scopes: ['openid'] },
      { id: 'd', platform: 'GMAIL', label: 'G', status: 'CONNECTED', authType: 'OAUTH', scopes: [] },
    ]);
    expect(cs.map((c) => [c.id, c.problem])).toEqual([['a', null], ['c', 'no posting permission']]);
    const xs = publishConnections('X', [
      { id: 'x1', platform: 'X', label: '@rina', status: 'CONNECTED', authType: 'OAUTH', scopes: ['tweet.write'] },
      { id: 'x2', platform: 'X', label: '@ro', status: 'CONNECTED', authType: 'OAUTH', scopes: ['tweet.read'] },
      { id: 'li', platform: 'LINKEDIN', label: 'Li', status: 'CONNECTED', authType: 'OAUTH', scopes: ['w_member_social'] },
    ]);
    expect(xs.map((c) => [c.id, c.problem])).toEqual([['x1', null], ['x2', 'no posting permission']]);
    const fb = publishConnections('FACEBOOK', [{ id: 'f1', platform: 'FACEBOOK', label: 'Page', status: 'NEEDS_ATTENTION', authType: 'OAUTH', scopes: ['pages_manage_posts'] }]);
    expect(fb[0].problem).toBe('needs reconnecting');
  });

  const post = (o: Partial<Post>): Post => ({
    id: 'p1', platform: 'LINKEDIN', body: 'Hello', hashtags: [], status: 'APPROVED', source: 'manual', scheduledFor: null, readyAt: null,
    approvedAt: null, error: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    createdBy: { id: 'u', name: 'Rina Das', email: 'r@x.test' }, approvedBy: null, events: [], ...o,
  });
  const renderDialog = (p: Post, role: 'ADMIN' | 'MEMBER', connections: unknown[] = []) => render(
    <SWRConfig value={{ provider: () => new Map(), fetcher: async (k: string) => (k.endsWith('/connections') ? connections : p) }}>
      <PostDialog workspaceId="w1" postId="p1" role={role} onOpenChange={() => {}} onChanged={() => {}} />
    </SWRConfig>,
  );

  it('shows the auto-publish switch to approvers on LinkedIn, with a hint when no account is connected', async () => {
    renderDialog(post({}), 'ADMIN');
    expect(await screen.findByTestId('auto-publish')).toBeInTheDocument();
    expect(await screen.findByText(/Connect LinkedIn on the Profiles page/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('hides the switch from members', async () => {
    renderDialog(post({}), 'MEMBER');
    await screen.findByText('Hello');
    expect(screen.queryByTestId('auto-publish')).toBeNull();
  });

  it('offers auto-publish on X only with a connected X account, and says it posts publicly because the approver opted in', async () => {
    const { unmount } = renderDialog(post({ platform: 'X' }), 'ADMIN', [
      { id: 'li', platform: 'LINKEDIN', label: 'My LinkedIn', status: 'CONNECTED', authType: 'OAUTH', scopes: ['w_member_social'] },
    ]);
    expect(await screen.findByText(/Sign in with X on the Profiles page/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Publish automatically on X' })).toBeDisabled();
    unmount();
    renderDialog(post({ platform: 'X' }), 'ADMIN', [
      { id: 'x1', platform: 'X', label: '@rinacodes', status: 'CONNECTED', authType: 'OAUTH', scopes: ['tweet.write'] },
    ]);
    const sw = await screen.findByRole('switch', { name: 'Publish automatically on X' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toHaveAttribute('aria-checked', 'false'); // off by default
    expect(screen.getByTestId('schedule-note')).toHaveTextContent(/Nothing is posted automatically/);
    fireEvent.click(sw);
    expect(screen.getByRole('combobox', { name: 'X account' })).toHaveValue('x1');
    expect(screen.getByTestId('schedule-note')).toHaveTextContent(/posts this publicly on X, only because you turned this on/);
  });

  it('Facebook auto-publish picks a Page and says it posts as the Page', async () => {
    renderDialog(post({ platform: 'FACEBOOK' }), 'ADMIN', [
      { id: 'f1', platform: 'FACEBOOK', label: 'Rina Codes', status: 'CONNECTED', authType: 'OAUTH', scopes: ['pages_manage_posts'] },
      { id: 'f2', platform: 'FACEBOOK', label: 'Old Page', status: 'NEEDS_ATTENTION', authType: 'OAUTH', scopes: ['pages_manage_posts'] },
    ]);
    const sw = await screen.findByRole('switch', { name: 'Publish automatically on Facebook' });
    await waitFor(() => expect(sw).toBeEnabled());
    fireEvent.click(sw);
    const select = screen.getByRole('combobox', { name: 'Facebook Page' });
    expect(select).toHaveValue('f1');
    expect(within(select).getByRole('option', { name: 'Old Page (needs reconnecting)' })).toBeDisabled();
    expect(screen.getByTestId('schedule-note')).toHaveTextContent(/publicly on Facebook as the Page/);
  });

  it('offers Mark published on READY posts and shows the link on PUBLISHED ones', async () => {
    const { unmount } = renderDialog(post({ status: 'READY' }), 'MEMBER');
    expect(await screen.findByRole('button', { name: /Mark published/ })).toBeInTheDocument();
    unmount();
    renderDialog(post({ status: 'PUBLISHED', externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1', publishedAt: '2026-12-06T10:00:00Z' }), 'MEMBER');
    const banner = await screen.findByTestId('published-banner');
    await waitFor(() => expect(within(banner).getByRole('link')).toHaveAttribute('href', 'https://www.linkedin.com/feed/update/urn:li:share:1'));
    expect(screen.queryByRole('button', { name: /Mark published/ })).toBeNull();
  });
});
