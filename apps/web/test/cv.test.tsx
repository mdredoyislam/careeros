import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AtsMeter, AtsPanel } from '@/components/cv/ats-panel';
import { CvDocument } from '@/components/cv/cv-document';
import { clean, CvEditor } from '@/components/cv/cv-editor';
import { diffContent, emptyContent, normalize, type CvContent } from '@/components/cv/types';
import { VersionHistory } from '@/components/cv/version-history';

const cv = (): CvContent => ({
  basics: { name: 'Ayesha Rahman', headline: 'Frontend Engineer', email: 'ayesha@mail.test', phone: '+880 1711 223344', location: 'Dhaka', links: ['linkedin.com/in/ayesha'] },
  summary: 'Frontend engineer with 4 years of React.',
  skills: ['Docker', 'React', 'TypeScript'],
  experience: [{ company: 'bKash', title: 'Senior Engineer', start: 'Jan 2023', end: 'Present', location: 'Dhaka', bullets: ['Led 4 engineers', 'Cut load time by 38%'] }],
  education: [{ school: 'BUET', degree: 'BSc CSE', start: '2015', end: '2019' }],
  projects: [{ name: 'Taka', link: 'github.com/a/taka', bullets: ['Built an expense tracker'] }],
  certifications: ['AWS CCP'],
});

describe('CvDocument', () => {
  it('renders real text under standard headings in a single column', () => {
    const { container } = render(<CvDocument content={cv()} template="modern" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Ayesha Rahman' })).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Summary', 'Skills', 'Experience', 'Projects', 'Education', 'Certifications']);
    expect(screen.getByText('Cut load time by 38%')).toBeInTheDocument();
    expect(screen.getByText('Jan 2023 – Present')).toBeInTheDocument();
    expect(container.querySelector('table, img, svg')).toBeNull();
    expect(container.querySelector('article')).toHaveAttribute('data-template', 'modern');
  });

  it('omits empty sections', () => {
    render(<CvDocument content={emptyContent()} />);
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });
});

describe('AtsMeter / AtsPanel', () => {
  it('exposes a labelled meter value', () => {
    render(<AtsMeter score={72.4} />);
    const m = screen.getByRole('meter', { name: 'ATS score' });
    expect(m).toHaveAttribute('aria-valuenow', '72');
    expect(m).toHaveAttribute('aria-valuetext', '72 out of 100, Fair');
    expect(screen.getByText('72')).toBeInTheDocument();
  });

  it('lists failing checks first and shows keywords', () => {
    render(<AtsPanel result={{
      version: 1, score: 55, words: 300,
      checks: [
        { id: 'sections', label: 'Standard sections', pass: true, weight: 15, hint: 'ok' },
        { id: 'metrics', label: 'Quantified achievements', pass: false, weight: 15, hint: '1 of 5 bullets' },
      ],
      keywords: { found: ['React'], missing: ['GraphQL'] },
    }} />);
    const items = within(screen.getByRole('list', { name: 'ATS checks' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Quantified achievements');
    expect(screen.getByText('GraphQL')).toBeInTheDocument();
    expect(screen.getByText(/1 of 2/)).toBeInTheDocument();
  });
});

describe('CvEditor', () => {
  it('edits fields and adds a job', () => {
    const onChange = vi.fn();
    render(<CvEditor value={cv()} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ayesha R.' } });
    expect(onChange.mock.lastCall![0].basics.name).toBe('Ayesha R.');
    fireEvent.click(screen.getByRole('button', { name: /Add job/ }));
    expect(onChange.mock.lastCall![0].experience).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Skills (comma separated)'), { target: { value: 'Go, Rust' } });
    expect(onChange.mock.lastCall![0].skills).toEqual(['Go', 'Rust']);
  });

  it('fills the summary and bullets from "Write with AI"', async () => {
    const onChange = vi.fn();
    const ai = vi.fn(async (t: { target: string }) => (t.target === 'summary' ? { summary: 'Polished summary' } : { bullets: ['Led four engineers'] }));
    render(<CvEditor value={cv()} onChange={onChange} onAiWrite={ai} />);
    fireEvent.click(screen.getByRole('button', { name: 'Write summary with AI' }));
    await waitFor(() => expect(onChange.mock.lastCall![0].summary).toBe('Polished summary'));
    fireEvent.click(screen.getAllByRole('button', { name: /Improve bullets for .* with AI/ })[0]);
    await waitFor(() => expect(onChange.mock.lastCall![0].experience[0].bullets).toEqual(['Led four engineers']));
    expect(ai).toHaveBeenCalledWith({ target: 'experience', index: 0 });
  });

  it('hides AI buttons without a model or when read-only', () => {
    const { unmount } = render(<CvEditor value={cv()} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: /with AI/ })).toBeNull();
    unmount();
    render(<CvEditor value={cv()} onChange={() => {}} disabled onAiWrite={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /with AI/ })).toBeNull();
  });

  it('is read-only for viewers', () => {
    render(<CvEditor value={cv()} onChange={() => {}} disabled />);
    expect(screen.getByLabelText('Full name')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Add job/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });
});

describe('helpers', () => {
  it('clean() trims and drops empty items', () => {
    const c = cv();
    c.skills = ['React', ' ', 'Go '];
    c.experience.push({ company: '', title: '', start: '', end: '', location: '', bullets: [''] });
    c.experience[0].bullets = ['Led 4 engineers', '', '  '];
    const out = clean(c);
    expect(out.skills).toEqual(['React', 'Go']);
    expect(out.experience).toHaveLength(1);
    expect(out.experience[0].bullets).toEqual(['Led 4 engineers']);
  });

  it('normalize() fills missing fields', () => {
    expect(normalize({ summary: 'x' } as Partial<CvContent>)).toMatchObject({ summary: 'x', skills: [], basics: { name: '' } });
  });

  it('diffContent() reports reorders and rewrites', () => {
    const a = cv();
    const b = structuredClone(a);
    b.skills = ['React', 'TypeScript', 'Docker'];
    b.experience[0].bullets = ['Cut page load time by 38%', 'Led 4 engineers'];
    const d = diffContent(a, b);
    expect(d).toContainEqual(expect.objectContaining({ section: 'Skills', kind: 'reordered' }));
    expect(d).toContainEqual(expect.objectContaining({ section: 'Senior Engineer · bKash', kind: 'rewritten', after: 'Cut page load time by 38%' }));
    expect(diffContent(a, structuredClone(a))).toEqual([]);
  });
});

describe('VersionHistory', () => {
  it('labels tailored versions and selects on click', () => {
    const onSelect = vi.fn();
    render(<VersionHistory selected={2} onSelect={onSelect} versions={[
      { id: 'b', number: 2, atsScore: 81, source: 'RULES_TAILORED', jobTitle: 'Backend', note: 'Tailored for Backend', createdAt: new Date().toISOString() },
      { id: 'a', number: 1, atsScore: 70, source: 'MANUAL', jobTitle: null, note: 'Created', createdAt: new Date().toISOString() },
    ]} />);
    expect(screen.getByText('Rules tailored')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /v2/ })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: /v1/ }));
    expect(onSelect).toHaveBeenCalledWith(1);
  });
});
