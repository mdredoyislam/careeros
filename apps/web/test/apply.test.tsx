import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchCard } from '@/components/agent/search-card';
import type { SavedSearch as AgentSearch } from '@/components/agent/model';
import { SearchDialog } from '@/components/discover/search-dialog';
import { SubmitPanel, TransitionButtons } from '@/components/jobs/actions';
import { autoApplySupported, handLink, submitPoll } from '@/components/jobs/model';
import { SubmitBadge } from '@/components/jobs/parts';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const LEVER = 'https://jobs.lever.co/acme/a7434f24-4a92-4771-9a5e-82d3f73da02f';

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({});
});

describe('auto-apply model', () => {
  it('matches the API host rules', () => {
    for (const u of [LEVER, 'https://job-boards.greenhouse.io/gitlab/jobs/8771512002', 'https://boards.greenhouse.io/x/jobs/1', 'https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245', 'https://apply.workable.com/blueground/j/DF694D45CA/']) {
      expect(autoApplySupported(u)).toBe(true);
    }
    for (const u of ['https://www.linkedin.com/jobs/view/1', 'http://jobs.lever.co/acme/a7434f24-4a92-4771-9a5e-82d3f73da02f', 'https://jobs.lever.co.evil.test/a/b', 'https://jobs.lever.co/acme', 'javascript:alert(1)', null, '']) {
      expect(autoApplySupported(u)).toBe(false);
    }
  });

  it('polls only while queued or running, and finds the by-hand link', () => {
    expect(submitPoll('QUEUED')).toBe(3000);
    expect(submitPoll('RUNNING')).toBe(3000);
    expect(submitPoll('NEEDS_USER')).toBe(0);
    expect(submitPoll(null)).toBe(0);
    expect(handLink('The form asks a question.\nApply by hand: https://jobs.lever.co/x/y/apply.')).toBe('https://jobs.lever.co/x/y/apply');
    expect(handLink('nothing here', 'https://jobs.test/1')).toBe('https://jobs.test/1');
    expect(handLink('see javascript:alert(1)', 'javascript:x')).toBeUndefined();
  });
});

describe('Approve with "Apply for me"', () => {
  it('shows the checkbox only when offered, and sends autoSubmit with the approval', async () => {
    const onDone = vi.fn();
    const { rerender } = render(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={['APPROVED', 'DRAFT']} onDone={onDone} />);
    expect(screen.queryByRole('checkbox', { name: /Apply for me/ })).toBeNull();
    rerender(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={['APPROVED', 'DRAFT']} onDone={onDone} offerAutoSubmit />);
    const box = screen.getByRole('checkbox', { name: /Apply for me/ });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/workspaces/w/applications/a/transition', { method: 'POST', body: { to: 'APPROVED', autoSubmit: true } });
  });

  it('a plain approval sends no autoSubmit; members (no APPROVED move) never see the box', async () => {
    const onDone = vi.fn();
    const { rerender } = render(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={['APPROVED', 'DRAFT']} onDone={onDone} offerAutoSubmit />);
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/workspaces/w/applications/a/transition', { method: 'POST', body: { to: 'APPROVED' } });
    rerender(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={['DRAFT']} onDone={onDone} offerAutoSubmit />);
    expect(screen.queryByRole('checkbox', { name: /Apply for me/ })).toBeNull();
  });
});

describe('SubmitPanel', () => {
  const base = { workspaceId: 'w', id: 'a', jobUrl: LEVER, onChanged: () => {} };

  it('offers "Apply for me" on a supported approved job, nothing on unsupported ones', () => {
    const { rerender } = render(<SubmitPanel {...base} status="APPROVED" state={null} canManage />);
    expect(screen.getByRole('button', { name: /Apply for me/ })).toBeInTheDocument();
    rerender(<SubmitPanel {...base} jobUrl="https://www.linkedin.com/jobs/view/1" status="APPROVED" state={null} canManage />);
    expect(screen.queryByTestId('submit-panel')).toBeNull();
    rerender(<SubmitPanel {...base} status="APPROVED" state={null} canManage={false} />);
    expect(screen.queryByTestId('submit-panel')).toBeNull();
  });

  it('queued: shows the state and a Cancel that calls the cancel endpoint', async () => {
    const onChanged = vi.fn();
    render(<SubmitPanel {...base} onChanged={onChanged} status="APPROVED" state="QUEUED" canManage />);
    expect(screen.getByTestId('submit-panel')).toHaveTextContent('Queued to apply');
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/workspaces/w/applications/a/auto-submit/cancel', { method: 'POST' });
  });

  it('needs you: shows the message, an Apply by hand link and Retry', async () => {
    const message = 'The form asks a question your CV doesn\'t answer:\n• Desired salary\nApply by hand: https://jobs.lever.co/acme/x/apply';
    render(<SubmitPanel {...base} status="APPROVED" state="NEEDS_USER" message={message} canManage />);
    expect(screen.getByText(/Desired salary/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Apply by hand/ })).toHaveAttribute('href', 'https://jobs.lever.co/acme/x/apply');
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/workspaces/w/applications/a/auto-submit', { method: 'POST' }));
  });

  it('running and done have no actions; done shows the proof; members see no buttons', () => {
    const { rerender } = render(<SubmitPanel {...base} status="APPROVED" state="RUNNING" canManage />);
    expect(screen.getByTestId('submit-panel')).toHaveTextContent('Applying…');
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<SubmitPanel {...base} status="SUBMITTED" state="DONE" message="Applied on Lever" proof="Application submitted!" canManage />);
    expect(screen.getByLabelText('Confirmation')).toHaveTextContent('Application submitted!');
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<SubmitPanel {...base} status="APPROVED" state="NEEDS_USER" message="x" canManage={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('list badge labels', () => {
    render(<><SubmitBadge state="DONE" /><SubmitBadge state="NEEDS_USER" /></>);
    expect(screen.getAllByTestId('submit-state').map((b) => b.textContent)).toEqual(['Applied by agent', 'Needs you']);
  });
});

describe('SearchDialog automation toggles', () => {
  it('"Search automatically" is a prominent choice, and the two agent toggles are sent with the search', async () => {
    api.mockImplementation(async (path: string) => (path.endsWith('/saved-searches') ? { id: 's1' } : []));
    const onSaved = vi.fn();
    render(<SWRConfig value={{ fetcher: async () => [{ id: 'cv1', title: 'Main CV' }], provider: () => new Map() }}>
      <SearchDialog open onOpenChange={() => {}} workspaceId="w1" onSaved={onSaved} />
    </SWRConfig>);
    await screen.findByRole('option', { name: 'Main CV' });
    const group = screen.getByRole('radiogroup', { name: 'Search automatically' });
    fireEvent.click(screen.getByRole('radio', { name: /Daily/ }));
    expect(group).toBeInTheDocument();
    expect(screen.getByText(/runs this search on its own every day/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Send drafts for approval/ })).toBeNull(); // only under autoDraft
    fireEvent.click(screen.getByRole('checkbox', { name: /Let the agent draft applications/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Send drafts for approval automatically/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /After I approve, apply for me/ }));
    expect(screen.getByText(/The agent never approves/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Keywords'), { target: { value: 'react' } });
    fireEvent.keyDown(screen.getByLabelText('Keywords'), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: /Save search/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [, opts] = api.mock.calls.find(([p]) => p === '/workspaces/w1/saved-searches')!;
    expect(opts.body).toMatchObject({ schedule: 'DAILY', autoDraft: true, autoRequestApproval: true, autoSubmit: true });
  });
});

describe('agent SearchCard', () => {
  const s = (o: Partial<AgentSearch> = {}): AgentSearch => ({
    id: 's1', name: 'Frontend', keywords: ['react'], location: null, remoteOnly: true, sources: ['LEVER'], cvId: 'cv1', minScore: 60,
    schedule: 'WEEKLY', autoDraft: true, maxDrafts: 2, lastRunAt: null, autoRequestApproval: true, autoSubmit: true, ...o,
  });
  it('shows the automatic schedule and what the agent may do', () => {
    const { rerender } = render(<SearchCard search={s()} canRun busy={false} active={false} onRun={() => {}} />);
    expect(screen.getByText(/Auto · Weekly/)).toBeInTheDocument();
    expect(screen.getByText(/Searches automatically every week/)).toBeInTheDocument();
    expect(screen.getByText('Sends for approval')).toBeInTheDocument();
    expect(screen.getByText('Applies after approval')).toBeInTheDocument();
    rerender(<SearchCard search={s({ autoRequestApproval: false, autoSubmit: false })} canRun busy={false} active={false} onRun={() => {}} />);
    expect(screen.queryByText('Sends for approval')).toBeNull();
    expect(screen.queryByText('Applies after approval')).toBeNull();
  });
});
