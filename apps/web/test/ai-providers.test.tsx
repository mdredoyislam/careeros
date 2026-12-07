import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddProviderDialog, ProviderList, type AiProvidersResponse, type CatalogEntry } from '@/components/ai/providers';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const catalog: CatalogEntry[] = [
  { kind: 'OPENAI', label: 'ChatGPT (OpenAI)', keyRequired: true, keyUrl: 'https://platform.openai.com/api-keys', note: 'billed', defaultBaseUrl: 'https://api.openai.com/v1', baseUrl: 'https://api.openai.com/v1' },
  { kind: 'GEMINI', label: 'Gemini (Google AI Studio)', keyRequired: true, keyUrl: 'https://aistudio.google.com/api-keys', note: 'free tier', defaultBaseUrl: 'x', baseUrl: 'x' },
  { kind: 'OLLAMA', label: 'Qwen / local model (Ollama)', keyRequired: false, keyUrl: null, note: 'free', defaultBaseUrl: 'http://localhost:11434/v1', baseUrl: null },
];
const data = (over: Partial<AiProvidersResponse> = {}): AiProvidersResponse => ({
  providers: [
    { id: 'a', kind: 'GEMINI', label: 'Gemini (Google AI Studio)', model: 'gemini-flash', baseUrl: null, hasKey: true, priority: 0, enabled: true, lastError: null, lastUsedAt: '2026-12-06T00:00:00Z' },
    { id: 'b', kind: 'OLLAMA', label: 'Qwen / local model (Ollama)', model: 'qwen2.5:3b', baseUrl: 'http://localhost:11434/v1', hasKey: false, priority: 1, enabled: true, lastError: 'unreachable', lastUsedAt: null },
  ],
  active: { engine: 'workspace', label: 'Gemini (Google AI Studio) · gemini-flash' },
  server: { pro: null, free: 'free', freeModel: 'qwen2.5:3b' },
  ...over,
});

beforeEach(() => { api.mockReset(); });

describe('ProviderList', () => {
  it('shows the model in use, order and health', () => {
    render(<ProviderList data={data()} base="/b" canManage onChange={() => {}} onAdd={() => {}} />);
    expect(screen.getByText('Gemini (Google AI Studio) · gemini-flash')).toBeInTheDocument();
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByText('Last error: unreachable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move Gemini (Google AI Studio) up' })).toBeDisabled();
  });

  it('reorders by swapping priorities', async () => {
    api.mockResolvedValue({});
    const onChange = vi.fn();
    render(<ProviderList data={data()} base="/b" canManage onChange={onChange} onAdd={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Qwen / local model (Ollama) up' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/b/b', { method: 'PATCH', body: { priority: 0 } });
    expect(api).toHaveBeenCalledWith('/b/a', { method: 'PATCH', body: { priority: 1 } });
  });

  it('hides management for non-admins and explains the empty state', () => {
    render(<ProviderList data={data({ providers: [], active: null })} base="/b" canManage={false} onChange={() => {}} onAdd={() => {}} />);
    expect(screen.queryByRole('button', { name: /Connect a model/ })).toBeNull();
    expect(screen.getByText(/server's free model \(qwen2.5:3b\)/)).toBeInTheDocument();
  });
});

describe('AddProviderDialog', () => {
  it('loads models for a key and connects the chosen one', async () => {
    api.mockResolvedValueOnce({ models: ['gemini-pro', 'gemini-flash'] }).mockResolvedValueOnce({});
    const onAdded = vi.fn();
    render(<AddProviderDialog open onOpenChange={() => {}} base="/b" catalog={catalog} onAdded={onAdded} />);
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'AIza-test-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load models' }));
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('gemini-pro'));
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(api).toHaveBeenLastCalledWith('/b', { method: 'POST', body: { kind: 'GEMINI', apiKey: 'AIza-test-key', baseUrl: undefined, model: 'gemini-pro' } });
  });

  it('prefills a local Qwen model without asking for a key', () => {
    render(<AddProviderDialog open onOpenChange={() => {}} base="/b" catalog={catalog} onAdded={() => {}} />);
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'OLLAMA' } });
    expect(screen.getByLabelText('Model')).toHaveValue('qwen2.5:3b');
    expect(screen.getByLabelText('API base URL')).toHaveValue('http://localhost:11434/v1');
    expect(screen.queryByLabelText(/API key/)).toBeNull();
  });
});
