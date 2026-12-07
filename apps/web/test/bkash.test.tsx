import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BkashCard, normalizePayer, PAYER_RE, TRX_RE } from '@/components/billing/bkash';
import { applyRoute } from '@/components/jobs/model';

const info = { number: '01770930936', priceBdt: 499, type: 'Personal (Send Money)' };

describe('bKash payment', () => {
  it('normalises Bangladeshi numbers the way the API does', () => {
    expect(normalizePayer('+880 1711-000000')).toBe('01711000000');
    expect(PAYER_RE.test(normalizePayer('01711 000 000'))).toBe(true);
    expect(PAYER_RE.test(normalizePayer('01211000000'))).toBe(false);
    expect(TRX_RE.test('9BG4K7XQ2M')).toBe(true);
    expect(TRX_RE.test('abc')).toBe(false);
  });

  it('shows the number and price, and posts payer + TrxID', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const orig = global.fetch;
    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const onSubmitted = vi.fn();
    render(<BkashCard workspaceId="w1" info={info} canPay pending={false} onSubmitted={onSubmitted} />);
    expect(screen.getByTestId('bkash-number')).toHaveTextContent('01770930936');
    expect(screen.getAllByText(/৳499/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(/Paid from/), { target: { value: '+8801711000000' } });
    fireEvent.change(screen.getByLabelText('Transaction ID'), { target: { value: '9bg4k7xq2m' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit payment/ }));
    await vi.waitFor(() => expect(onSubmitted).toHaveBeenCalled());
    expect(calls[0]).toEqual({ url: '/api/workspaces/w1/billing/bkash', body: { payerNumber: '01711000000', trxId: '9BG4K7XQ2M' } });
    global.fetch = orig;
  });

  it('members see the steps but cannot submit; a pending request blocks a second one', () => {
    const { rerender } = render(<BkashCard workspaceId="w1" info={info} canPay={false} pending={false} onSubmitted={() => {}} />);
    expect(screen.queryByRole('button', { name: /Submit payment/ })).toBeNull();
    rerender(<BkashCard workspaceId="w1" info={info} canPay pending onSubmitted={() => {}} />);
    expect(screen.getByText(/already waiting for review/)).toBeInTheDocument();
  });
});

describe('apply route', () => {
  it('prefers a supported job form, falls back to email only with a connected mailbox', () => {
    expect(applyRoute({ url: 'https://boards.greenhouse.io/acme/jobs/1', applyEmail: 'hr@x.test' }, true)).toBe('site');
    expect(applyRoute({ url: 'https://bdjobs.com/h/details/1', applyEmail: 'hr@x.test' }, true)).toBe('email');
    expect(applyRoute({ url: 'https://bdjobs.com/h/details/1', applyEmail: 'hr@x.test' }, false)).toBeNull();
    expect(applyRoute({ url: null, applyEmail: null }, true)).toBeNull();
  });
});
