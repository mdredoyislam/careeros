import { fireEvent, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { EmptyLeads } from '@/components/discover/lead-feed';
import { addKeywords, autopilotSearch, emptySearch, parseBoards, runToast, safeHref, scoreTone, type Lead, type SavedSearch } from '@/components/discover/model';
import { LeadCard, ScoreBadge, SearchCard } from '@/components/discover/parts';
import { SearchDialog } from '@/components/discover/search-dialog';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const lead = (over: Partial<Lead> = {}): Lead => ({
  id: 'l1', searchId: 's1', source: 'REMOTIVE', url: 'https://remotive.com/jobs/1', title: 'Senior React Engineer', company: 'Acme', location: 'Worldwide',
  remote: true, snippet: 'We use React.', postedAt: null, score: 85, status: 'NEW', jobId: null, foundAt: '2026-12-05T00:00:00Z', search: { id: 's1', name: 'React' }, ...over,
});
const search = (over: Partial<SavedSearch> = {}): SavedSearch => ({
  id: 's1', name: 'React roles', keywords: ['react', 'typescript'], location: null, remoteOnly: true, sources: ['REMOTIVE', 'GREENHOUSE'], boards: ['greenhouse:acme'],
  cvId: null, minScore: 60, schedule: 'DAILY', autoDraft: false, maxDrafts: 3, autoRequestApproval: false, autoSubmit: false, lastRunAt: null, createdAt: '2026-12-01T00:00:00Z', ...over,
});

describe('discover model', () => {
  it('tones scores: >=80 success, >=60 brand, else outline', () => {
    expect([scoreTone(95), scoreTone(80), scoreTone(79), scoreTone(60), scoreTone(59), scoreTone(null)]).toEqual(['success', 'success', 'brand', 'brand', 'outline', 'outline']);
  });

  it('parses boards and flags bad lines', () => {
    expect(parseBoards('greenhouse:acme\nlever:beta, rss:https://x.test/feed\n\nworkday:x\ngreenhouse:../etc\nrss:ftp://x')).toEqual({
      boards: ['greenhouse:acme', 'lever:beta', 'rss:https://x.test/feed'], invalid: ['workday:x', 'greenhouse:../etc', 'rss:ftp://x'],
    });
    expect(parseBoards('ashby:ramp\nworkable:zego\nworkable:evil.test/x\nashby:')).toEqual({ boards: ['ashby:ramp', 'workable:zego'], invalid: ['workable:evil.test/x', 'ashby:'] });
  });

  it('adds keyword chips deduped and capped at 10', () => {
    expect(addKeywords(['React'], 'react, node , ,go')).toEqual(['React', 'node', 'go']);
    expect(addKeywords(Array.from({ length: 9 }, (_, i) => `k${i}`), 'a,b,c')).toHaveLength(10);
    expect(addKeywords([], 'x'.repeat(80))[0]).toHaveLength(60);
  });

  it('only links http(s)', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('https://x.test/a')).toBe('https://x.test/a');
  });

  it('summarises a run', () => {
    expect(runToast({ found: 3, created: 2, updated: 1, errors: [], leads: [] })).toEqual({ title: '3 matches: 2 new, 1 already seen', tone: 'success' });
    expect(runToast({ found: 0, created: 0, updated: 0, errors: [{ source: 'RSS', message: 'x' }], leads: [] })).toMatchObject({ tone: 'warning', description: '1 source failed: RSS feeds' });
  });
});

describe('autopilot preset', () => {
  it('blank searches stay manual; the autopilot preset turns on the agent and still routes every draft to approval', () => {
    expect(emptySearch()).toMatchObject({ autoDraft: false, autoTailor: false, schedule: 'OFF', sources: expect.arrayContaining(['BDJOBS', 'LINKEDIN']) });
    expect(autopilotSearch()).toMatchObject({ schedule: 'DAILY', autoDraft: true, autoTailor: true, autoRequestApproval: true });
  });
});

describe('LeadCard', () => {
  it('flags an ad that takes CVs by email, and names bdjobs', () => {
    render(<LeadCard lead={lead({ source: 'BDJOBS', applyEmail: 'hr@acme.test' })} canWrite busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={() => {}} />);
    expect(screen.getByText('Apply by email')).toBeInTheDocument();
    expect(screen.getAllByText(/bdjobs/).length).toBeGreaterThan(0);
  });

  it('renders text as plain text, never HTML', () => {
    const { container } = render(<LeadCard lead={lead({ title: '<img src=x onerror=alert(1)>', snippet: '<b>bold</b>' })} canWrite busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={() => {}} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  });

  it('shows score, source and remote, and wires actions', () => {
    const onStatus = vi.fn(), onImport = vi.fn();
    render(<LeadCard lead={lead()} canWrite busy={false} onStatus={onStatus} onImport={onImport} onOpenJob={() => {}} />);
    expect(screen.getByText('85% match')).toBeInTheDocument();
    expect(screen.getByText('Remotive')).toBeInTheDocument();
    expect(screen.getByText('Remote')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Posting/ })).toHaveAttribute('rel', expect.stringContaining('noopener'));
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/ }));
    fireEvent.click(screen.getByRole('button', { name: /Import to Applications/ }));
    expect(onStatus.mock.calls).toEqual([['SAVED'], ['DISMISSED']]);
    expect(onImport).toHaveBeenCalledOnce();
  });

  it('credits Remote OK with a followed link back, and labels Upwork leads', () => {
    const { unmount } = render(<LeadCard lead={lead({ source: 'REMOTEOK', url: 'https://remoteok.com/remote-jobs/1' })} canWrite={false} busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={() => {}} />);
    expect(screen.getByText('Remote OK')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Posting on Remote OK/ });
    expect(link).toHaveAttribute('href', 'https://remoteok.com/remote-jobs/1');
    expect(link.getAttribute('rel')).not.toMatch(/nofollow/);
    unmount();
    render(<LeadCard lead={lead({ source: 'UPWORK', url: 'https://www.upwork.com/jobs/~01abc' })} canWrite={false} busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={() => {}} />);
    expect(screen.getByText('Upwork')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Posting' })).toHaveAttribute('rel', expect.stringContaining('nofollow'));
  });

  it('hides actions for viewers and unsafe links', () => {
    render(<LeadCard lead={lead({ url: 'javascript:alert(1)' })} canWrite={false} busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={() => {}} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('offers "Open job" once imported', () => {
    const onOpenJob = vi.fn();
    render(<LeadCard lead={lead({ status: 'IMPORTED', jobId: 'j9' })} canWrite busy={false} onStatus={() => {}} onImport={() => {}} onOpenJob={onOpenJob} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open job' }));
    expect(onOpenJob).toHaveBeenCalledWith('j9');
    expect(screen.queryByRole('button', { name: /Import/ })).toBeNull();
  });
});

describe('ScoreBadge, SearchCard and empty state', () => {
  it('explains missing scores', () => {
    render(<ScoreBadge score={null} />);
    expect(screen.getByText('No score')).toHaveAttribute('title', expect.stringMatching(/CV/));
  });

  it('runs a search', () => {
    const onRun = vi.fn();
    render(<ul><SearchCard s={search()} canWrite running={false} active={false} onSelect={() => {}} onRun={onRun} onEdit={() => {}} onDelete={() => {}} /></ul>);
    expect(screen.getByText('Remotive · Greenhouse')).toBeInTheDocument();
    expect(screen.getByText(/Daily · never run/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Run now/ }));
    expect(onRun).toHaveBeenCalledOnce();
  });

  it('empty state names the free sources', () => {
    render(<EmptyLeads hasSearches={false} />);
    expect(screen.getByText(/bdjobs, LinkedIn, Facebook, X, Remotive and Arbeitnow need no login/)).toBeInTheDocument();
  });
});

describe('SearchDialog', () => {
  const renderDialog = (s?: SavedSearch) =>
    render(<SWRConfig value={{ fetcher: async () => [{ id: 'cv1', title: 'Main CV' }], provider: () => new Map() }}>
      <SearchDialog open onOpenChange={() => {}} workspaceId="w1" search={s} onSaved={() => {}} />
    </SWRConfig>);

  it('shows the autoDraft wording and needs a keyword to save', async () => {
    renderDialog();
    expect(await screen.findByRole('option', { name: 'Main CV' })).toBeInTheDocument();
    expect(screen.getByText('Let the agent draft applications (you still approve each)')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: /Save search/ });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Keywords'), { target: { value: 'react' } });
    fireEvent.keyDown(screen.getByLabelText('Keywords'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove react' })).toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it('opens with the autopilot preset and sends autoTailor', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const orig = global.fetch;
    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ id: 's9' }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    render(<SWRConfig value={{ fetcher: async () => [{ id: 'cv1', title: 'Main CV' }], provider: () => new Map() }}>
      <SearchDialog open onOpenChange={() => {}} workspaceId="w1" preset={autopilotSearch()} onSaved={() => {}} />
    </SWRConfig>);
    await screen.findByRole('option', { name: 'Main CV' });
    expect(screen.getByRole('checkbox', { name: /Tailor my CV/ })).toBeChecked();
    fireEvent.change(screen.getByLabelText('Keywords'), { target: { value: 'react' } });
    fireEvent.keyDown(screen.getByLabelText('Keywords'), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: /Save search/ }));
    await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith('/saved-searches'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/saved-searches'))!.body).toMatchObject({ autoDraft: true, autoTailor: true, autoRequestApproval: true, schedule: 'DAILY' });
    global.fetch = orig;
  });

  it('offers the new sources but not Upwork, and asks Ashby/Workable for a board', async () => {
    renderDialog();
    await screen.findByRole('option', { name: 'Main CV' });
    for (const name of ['bdjobs', 'LinkedIn', 'Facebook', 'Jobicy', 'Himalayas', 'Remote OK', 'Ashby', 'Workable']) expect(screen.getByRole('checkbox', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Upwork/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Ashby/ }));
    expect(screen.getByText(/Ashby needs at least one line above, e\.g\. ashby:acme/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Company boards/), { target: { value: 'ashby:ramp' } });
    expect(screen.queryByText(/needs at least one line/)).toBeNull();
  });

  it('prefills when editing and flags bad board lines', async () => {
    renderDialog(search());
    await screen.findByRole('option', { name: 'Main CV' });
    expect(screen.getByRole('button', { name: 'Remove typescript' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Company boards/)).toHaveValue('greenhouse:acme');
    fireEvent.change(screen.getByLabelText(/Company boards/), { target: { value: 'greenhouse:acme\nworkday:x' } });
    expect(screen.getByText(/Not recognised: workday:x/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save changes/ })).toBeDisabled();
  });
});
