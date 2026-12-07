import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TransitionButtons } from '@/components/jobs/actions';
import { ApplicationBoard } from '@/components/jobs/board';
import { groupByColumn, moveLabel, safeHref, scoreTone, type ApplicationRow } from '@/components/jobs/model';
import { ScoreRing, Timeline } from '@/components/jobs/parts';

vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const row = (id: string, status: ApplicationRow['status'], score: number | null = 50): ApplicationRow => ({
  id, status, matchScore: score, cvVersionId: 'v1', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z', submittedAt: null,
  job: { id: `j${id}`, title: `Role ${id}`, company: `Co ${id}`, url: null, location: null, remote: false, source: 'MANUAL' },
});

describe('jobs model', () => {
  it('groups statuses into board columns', () => {
    const g = groupByColumn([row('1', 'DRAFT'), row('2', 'OFFER'), row('3', 'INTERVIEW'), row('4', 'WITHDRAWN')]);
    expect(g.draft.map((r) => r.id)).toEqual(['1']);
    expect(g.interview.map((r) => r.id)).toEqual(['2', '3']);
    expect(g.closed.map((r) => r.id)).toEqual(['4']);
    expect(g.review).toEqual([]);
  });

  it('labels moves by context', () => {
    expect(moveLabel('PENDING_APPROVAL', 'DRAFT')).toBe('Reject');
    expect(moveLabel('APPROVED', 'DRAFT')).toBe('Reopen as draft');
    expect(moveLabel('APPROVED', 'SUBMITTED')).toBe('Mark as submitted');
  });

  it('only links http(s) job URLs', () => {
    expect(safeHref('https://x.test/job')).toBe('https://x.test/job');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
  });

  it('tones scores', () => {
    expect([scoreTone(85), scoreTone(50), scoreTone(10), scoreTone(null)]).toEqual(['success', 'warning', 'danger', 'outline']);
  });
});

describe('ApplicationBoard', () => {
  it('renders desktop columns and a grouped mobile list with links', () => {
    render(<ApplicationBoard rows={[row('1', 'DRAFT'), row('2', 'PENDING_APPROVAL', 80)]} hrefFor={(id) => `/a/${id}`} />);
    const board = screen.getByTestId('board');
    expect(within(board).getByRole('region', { name: 'In review' })).toHaveTextContent('Role 2');
    expect(within(board).getByRole('region', { name: 'In review' })).toHaveTextContent('80% match');
    const list = screen.getByTestId('list');
    // Empty stages are hidden on mobile so the list stays short.
    expect(within(list).queryByRole('region', { name: 'Closed' })).toBeNull();
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/a/1', '/a/2']);
  });

  it('shows an empty state', () => {
    render(<ApplicationBoard rows={[]} hrefFor={(id) => id} />);
    expect(screen.getByText('No applications yet')).toBeInTheDocument();
  });
});

describe('TransitionButtons', () => {
  it('renders nothing for viewers (no allowed moves)', () => {
    const { container } = render(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={[]} onDone={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers "Open job & apply" then "Mark as submitted" once approved, never an auto-submit', () => {
    render(<TransitionButtons workspaceId="w" id="a" status="APPROVED" next={['SUBMITTED', 'DRAFT', 'WITHDRAWN']} jobUrl="https://jobs.test/1" onDone={() => {}} />);
    const open = screen.getByRole('link', { name: /Open job & apply/ });
    expect(open).toHaveAttribute('href', 'https://jobs.test/1');
    expect(open).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(screen.getByRole('button', { name: /Mark as submitted/ })).toBeInTheDocument();
  });

  it('asks for a note before rejecting', () => {
    render(<TransitionButtons workspaceId="w" id="a" status="PENDING_APPROVAL" next={['APPROVED', 'DRAFT']} onDone={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }));
    expect(screen.getByLabelText('What should change?')).toBeRequired();
  });
});

describe('ScoreRing and Timeline', () => {
  it('announces the score', () => {
    render(<ScoreRing score={72} />);
    expect(screen.getByRole('img', { name: 'Match score 72 out of 100' })).toBeInTheDocument();
  });

  it('describes events and shows reviewer notes', () => {
    render(<Timeline events={[
      { id: '1', from: null, to: 'DRAFT', note: null, createdAt: '2026-12-01T00:00:00Z', actor: { id: 'u', name: 'Rina' } },
      { id: '2', from: 'PENDING_APPROVAL', to: 'DRAFT', note: 'Shorten it', createdAt: '2026-12-02T00:00:00Z', actor: { id: 'v', name: 'Admin' } },
    ]} />);
    expect(screen.getByText('created the application')).toBeInTheDocument();
    expect(screen.getByText('sent it back for changes')).toBeInTheDocument();
    expect(screen.getByText('Shorten it')).toBeInTheDocument();
  });
});
