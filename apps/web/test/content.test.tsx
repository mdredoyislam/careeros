import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CharCounter } from '@/components/content/char-counter';
import { PlatformTabs } from '@/components/content/composer';
import { PostPreview } from '@/components/content/post-preview';
import { canDo, compose, countChars, parseHashtags, startOfWeek, weekBuckets, type Post } from '@/components/content/rules';
import { Timeline } from '@/components/content/timeline';
import { VariantPicker } from '@/components/content/variant-picker';
import { WeekView } from '@/components/content/week-view';

const post = (o: Partial<Post>): Post => ({
  id: 'p1', platform: 'X', body: 'Hello world', hashtags: [], status: 'SCHEDULED', source: 'manual', scheduledFor: null, readyAt: null,
  approvedAt: null, error: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  createdBy: { id: 'u', name: 'Rina Das', email: 'r@x.test' }, approvedBy: null, ...o,
});

describe('content rules (mirror of the API)', () => {
  it('counts URLs as 23 on X', () => {
    expect(countChars('X', 'see https://example.org/' + 'a'.repeat(80))).toBe(4 + 23);
    expect(countChars('LINKEDIN', 'abc')).toBe(3);
  });
  it('parses and composes hashtags', () => {
    expect(parseHashtags('#career, aws  aws #Open-Source')).toEqual(['career', 'aws', 'OpenSource']);
    expect(compose('Body', ['a', 'b'])).toBe('Body\n\n#a #b');
  });
  it('mirrors permissions: members cannot approve, viewers cannot act', () => {
    expect(canDo('MEMBER', 'PENDING_APPROVAL', 'approve')).toBe(false);
    expect(canDo('ADMIN', 'PENDING_APPROVAL', 'approve')).toBe(true);
    expect(canDo('VIEWER', 'DRAFT', 'edit')).toBe(false);
    expect(canDo('MEMBER', 'DRAFT', 'schedule')).toBe(false);
    expect(canDo('MEMBER', 'APPROVED', 'schedule')).toBe(true);
  });
  it('buckets scheduled posts by day from Monday', () => {
    const start = startOfWeek(new Date(2026, 11, 6, 15)); // Sunday
    expect(start.getDay()).toBe(1);
    expect(start.getDate()).toBe(30); // Mon 30 Nov
    const b = weekBuckets([
      post({ id: 'a', scheduledFor: new Date(2026, 11, 2, 9).toISOString() }),
      post({ id: 'b', scheduledFor: new Date(2026, 11, 2, 8).toISOString() }),
      post({ id: 'c', scheduledFor: new Date(2026, 11, 2, 8).toISOString(), status: 'CANCELLED' }),
    ], start);
    expect(b[2].items.map((p) => p.id)).toEqual(['b', 'a']);
    expect(b.reduce((n, d) => n + d.items.length, 0)).toBe(2);
  });
});

describe('CharCounter', () => {
  it('shows the live count against the platform limit', () => {
    const { rerender } = render(<CharCounter platform="X" body="hello" hashtags={['hi']} />);
    expect(screen.getByTestId('char-count')).toHaveTextContent('10 / 280');
    rerender(<CharCounter platform="X" body={'a'.repeat(300)} hashtags={[]} />);
    expect(screen.getByTestId('char-count').parentElement).toHaveClass('text-destructive');
    rerender(<CharCounter platform="LINKEDIN" body="hello" hashtags={[]} />);
    expect(screen.getByTestId('char-count')).toHaveTextContent('5 / 3,000');
  });
});

describe('PlatformTabs and PostPreview', () => {
  it('switches platform and renders a per-platform preview', () => {
    const onChange = vi.fn();
    render(<PlatformTabs value="LINKEDIN" onChange={onChange} />);
    expect(screen.getByRole('tab', { name: /LinkedIn/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /X/ }));
    expect(onChange).toHaveBeenCalledWith('X');
  });
  it('previews escape-free text and hashtags', () => {
    const { rerender } = render(<PostPreview platform="X" body="<b>hi</b>" hashtags={['aws']} author="Rina Das" />);
    const x = screen.getByTestId('preview-X');
    expect(x).toHaveTextContent('<b>hi</b>');
    expect(x).toHaveTextContent('#aws');
    expect(x).toHaveTextContent('@rinadas');
    rerender(<PostPreview platform="LINKEDIN" body="hi" hashtags={[]} author="Rina Das" />);
    expect(screen.getByTestId('preview-LINKEDIN')).toHaveTextContent('Repost');
    rerender(<PostPreview platform="FACEBOOK" body="hi" hashtags={[]} author="Rina Das" />);
    expect(screen.getByTestId('preview-FACEBOOK')).toHaveTextContent('Share');
  });
});

describe('VariantPicker', () => {
  it('lets the user pick a variant', () => {
    const onPick = vi.fn();
    const variants = [{ body: 'One', hashtags: ['a'], source: 'rules' as const }, { body: 'Two', hashtags: [], source: 'rules' as const }];
    render(<VariantPicker platform="X" variants={variants} source="rules" onPick={onPick} picked={null} />);
    expect(screen.getByText(/Template drafts/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('radio')[1]);
    expect(onPick).toHaveBeenCalledWith(variants[1], 1);
  });
});

describe('Timeline', () => {
  it('shows status changes with the scheduler as actor when none', () => {
    render(<Timeline events={[
      { id: '1', from: null, to: 'DRAFT', note: 'Created', createdAt: '2026-12-01T00:00:00Z', actor: { id: 'u', name: 'Rina Das', email: '' } },
      { id: '2', from: 'SCHEDULED', to: 'READY', note: null, createdAt: '2026-12-02T00:00:00Z', actor: null },
    ]} />);
    const items = within(screen.getByRole('list', { name: 'Post timeline' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Draft · Rina Das');
    expect(items[1]).toHaveTextContent('Ready to post · Scheduler');
  });
});

describe('WeekView', () => {
  it('renders the grid and mobile list, and opens a post', () => {
    const onOpen = vi.fn();
    const now = new Date(2026, 11, 2, 10);
    render(<WeekView now={now} onOpen={onOpen} posts={[post({ id: 'x1', body: 'Scheduled one', scheduledFor: new Date(2026, 11, 3, 9, 30).toISOString() })]} />);
    expect(within(screen.getByTestId('week-grid')).getByText('Scheduled one')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('week-list')).getByText('Scheduled one'));
    expect(onOpen).toHaveBeenCalledWith('x1');
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(screen.getByText('Nothing scheduled this week.')).toBeInTheDocument();
  });
});
