import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportIntoDialog, ImportNewDialog } from '@/components/cv/import-dialog';

const api = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error { constructor(public status: number, m: string) { super(m); } } }));
vi.mock('sonner', () => ({ toast }));

const pdf = () => new File(['%PDF-1.7 fake'], 'Rahim CV.pdf', { type: 'application/pdf' });
const choose = (f: File) => fireEvent.change(screen.getByLabelText('CV file'), { target: { files: [f] } });

beforeEach(() => { api.mockReset(); Object.values(toast).forEach((f) => f.mockReset()); });

describe('ImportNewDialog', () => {
  it('uploads the file as multipart and reports what was left out', async () => {
    api.mockResolvedValue({ id: 'cv1', import: { engine: 'ai', dropped: ['Skill: "Kubernetes"'], kept: [] } });
    const onDone = vi.fn();
    render(<ImportNewDialog open onOpenChange={() => {}} path="/workspaces/w/cvs" onDone={onDone} />);
    expect(screen.getByRole('button', { name: /Import/ })).toBeDisabled();
    choose(pdf());
    expect(screen.getByText(/Rahim CV\.pdf/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title (optional)'), { target: { value: 'My CV' } });
    fireEvent.click(screen.getByRole('button', { name: /Import/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [path, init] = api.mock.lastCall!;
    expect(path).toBe('/workspaces/w/cvs/import');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('title')).toBe('My CV');
    expect(((init.body as FormData).get('file') as File).name).toBe('Rahim CV.pdf');
    expect(toast.success.mock.lastCall![1].description).toMatch(/1 item\(s\) left out/);
  });

  it('refuses unsupported and oversized files before uploading', () => {
    render(<ImportNewDialog open onOpenChange={() => {}} path="/p" onDone={() => {}} />);
    choose(new File(['x'], 'old.doc'));
    expect(toast.error).toHaveBeenLastCalledWith('Save it as .docx or PDF first');
    choose(new File(['x'], 'photo.png'));
    expect(toast.error).toHaveBeenLastCalledWith('Upload a PDF, Word (.docx) or .txt file');
    const big = new File(['x'], 'big.pdf');
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 });
    choose(big);
    expect(toast.error).toHaveBeenLastCalledWith('That file is larger than 5 MB');
    expect(screen.getByRole('button', { name: /Import/ })).toBeDisabled();
    expect(api).not.toHaveBeenCalled();
  });
});

describe('ImportIntoDialog', () => {
  it('updates the CV as a new version and says what it kept', async () => {
    api.mockResolvedValue({ number: 4, previous: 3, import: { engine: 'rules', dropped: [], kept: ['certifications'] } });
    const onDone = vi.fn();
    render(<ImportIntoDialog open onOpenChange={() => {}} base="/workspaces/w/cvs/c1" version={3} onDone={onDone} />);
    expect(screen.getByText(/new version after v3/)).toBeInTheDocument();
    choose(pdf());
    fireEvent.click(screen.getByRole('button', { name: /Update CV/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.mock.lastCall![0]).toBe('/workspaces/w/cvs/c1/import');
    expect(toast.success.mock.lastCall![0]).toMatch(/Updated to version 4 with built-in rules/);
    expect(toast.success.mock.lastCall![1].description).toMatch(/kept your certifications/);
  });
});
