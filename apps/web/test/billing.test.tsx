import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isSubscribed, pollUntil, RenewalLine, StripeActions, SubscriptionBadge, useCheckoutReturn, type StripeSummary,
} from '@/components/billing/subscription';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));

const off: StripeSummary = { enabled: true, subscriptionStatus: null, currentPeriodEnd: null, hasCustomer: false };
const active: StripeSummary = { enabled: true, subscriptionStatus: 'active', currentPeriodEnd: '2027-01-06T00:00:00Z', hasCustomer: true };
const noop = () => undefined;

afterEach(() => { vi.clearAllMocks(); window.history.replaceState(null, '', '/'); });

describe('isSubscribed', () => {
  it('matches the API rule: past_due still holds Pro, canceled does not', () => {
    expect(isSubscribed(active)).toBe(true);
    expect(isSubscribed({ ...active, subscriptionStatus: 'past_due' })).toBe(true);
    expect(isSubscribed({ ...active, subscriptionStatus: 'canceled' })).toBe(false);
    expect(isSubscribed(undefined)).toBe(false);
  });
});

describe('SubscriptionBadge / RenewalLine', () => {
  it('labels statuses and shows the renewal date', () => {
    render(<><SubscriptionBadge status="past_due" /><RenewalLine stripe={active} /></>);
    expect(screen.getByText('Payment due')).toBeInTheDocument();
    expect(screen.getByText(/Renews/)).toBeInTheDocument();
    expect(screen.getByText(/2027/)).toHaveAttribute('dateTime', active.currentPeriodEnd);
  });
  it('renders nothing without a period', () => {
    const { container } = render(<RenewalLine stripe={off} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('StripeActions', () => {
  it('on Free: card upgrade is primary, manual request secondary, no portal without a customer', () => {
    const onCheckout = vi.fn();
    const onRequest = vi.fn();
    render(<StripeActions plan="FREE" stripe={off} pending={false} busy={false} onCheckout={onCheckout} onPortal={noop} onRequest={onRequest} />);
    const buttons = screen.getAllByRole('button').map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Upgrade with card', 'Request upgrade']);
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade with card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Request upgrade' }));
    expect(onCheckout).toHaveBeenCalledOnce();
    expect(onRequest).toHaveBeenCalledOnce();
  });
  it('hides the request button while one is pending', () => {
    render(<StripeActions plan="FREE" stripe={off} pending busy={false} onCheckout={noop} onPortal={noop} onRequest={noop} />);
    expect(screen.queryByRole('button', { name: 'Request upgrade' })).toBeNull();
  });
  it('on Pro with a customer: only Manage subscription', () => {
    const onPortal = vi.fn();
    render(<StripeActions plan="PRO" stripe={active} pending={false} busy={false} onCheckout={noop} onPortal={onPortal} onRequest={noop} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Manage subscription' }));
    expect(onPortal).toHaveBeenCalledOnce();
  });
});

describe('pollUntil', () => {
  it('stops as soon as the condition holds', async () => {
    const load = vi.fn().mockResolvedValueOnce({ plan: 'FREE' }).mockResolvedValueOnce({ plan: 'PRO' });
    expect(await pollUntil(load, (s: { plan: string }) => s.plan === 'PRO', 5, 1)).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('gives up after the last try', async () => {
    const load = vi.fn().mockResolvedValue({ plan: 'FREE' });
    expect(await pollUntil(load, (s: { plan: string }) => s.plan === 'PRO', 3, 1)).toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('useCheckoutReturn', () => {
  it('on success: toasts, strips the param, polls until Pro', async () => {
    window.history.replaceState(null, '', '/w/ws1/billing?checkout=success&tab=x');
    const reload = vi.fn().mockResolvedValueOnce({ plan: 'PRO' });
    const onPro = vi.fn();
    renderHook(() => useCheckoutReturn(reload, onPro));
    expect(window.location.search).toBe('?tab=x');
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Payment received/));
    await waitFor(() => expect(onPro).toHaveBeenCalledOnce());
  });
  it('on cancel: info toast, no polling', async () => {
    window.history.replaceState(null, '', '/w/ws1/billing?checkout=cancelled');
    const reload = vi.fn();
    await act(async () => { renderHook(() => useCheckoutReturn(reload)); });
    expect(window.location.search).toBe('');
    expect(toast.info).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
  it('does nothing without the param', () => {
    const reload = vi.fn();
    renderHook(() => useCheckoutReturn(reload));
    expect(reload).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
