import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn(), process: vi.fn(), success: undefined as undefined | (() => void), pending: undefined as undefined | (() => void), busy: undefined as undefined | ((busy: boolean) => void) }));
vi.mock('@/hooks/useFundingIntegration', () => ({ useFundingIntegration: () => ({
  createPaymentIntent: mocks.create, processPayment: mocks.process, isProcessing: false,
}) }));
vi.mock('@/components/payment/StripeCardPayment', () => ({ StripeCardPaymentWrapper: (props: { onSuccess: () => void; onPending?: () => void; onProcessingChange?: (busy: boolean) => void }) => {
  mocks.success = props.onSuccess;
  mocks.pending = props.onPending;
  mocks.busy = props.onProcessingChange;
  return <button onClick={props.onSuccess}>Submit test card</button>;
} }));
vi.mock('@/components/payment-hub/PaymentMethodSelector', () => ({ PaymentMethodSelector: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
import { PaymentMethodStep } from '@/components/payment-hub/PaymentMethodStep';

describe('payment step confirmation boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ clientSecret: 'test-only', paymentIntentId: 'pi_provider', orderId: 'actual-order' });
  });
  async function submit() {
    const next = vi.fn();
    render(<PaymentMethodStep data={{ amount: '10.50', paymentMethod: 'card' }} onNext={next} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pay with Card' }));
    const submitCard = await screen.findByRole('button', { name: 'Submit test card' });
    await act(async () => { fireEvent.click(submitCard); });
    return next;
  }
  it('uses the stored order/provider IDs and holds confirmed payments pending settlement', async () => {
    mocks.process.mockResolvedValue({ success: false, paymentConfirmed: true, status: 'pending_settlement' });
    const next = await submit();
    expect(mocks.create).toHaveBeenCalledWith(1050);
    expect(mocks.process).toHaveBeenCalledWith('pi_provider', 'actual-order', 1050);
    await screen.findByText('Payment received — settlement pending');
    expect(next).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    mocks.success?.();
    expect(mocks.process).toHaveBeenCalledTimes(1);
  });
  it.each([null, { success: false }, { success: true }])('does not advance or offer another payment on unverified response %#', async result => {
    mocks.process.mockResolvedValue(result);
    const next = await submit();
    await screen.findByText('Payment needs verification');
    expect(next).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
  it('holds a rejected confirmation for review instead of permitting another charge', async () => {
    mocks.process.mockRejectedValue(new Error('connection lost'));
    const next = await submit();
    await screen.findByText('Payment needs verification');
    expect(next).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
  it('does not show a card form for an incomplete creation response', async () => {
    mocks.create.mockResolvedValue({ clientSecret: 'test-only' });
    render(<PaymentMethodStep data={{ amount: '10.50', paymentMethod: 'card' }} onNext={vi.fn()} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pay with Card' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Submit test card' })).not.toBeInTheDocument();
  });
  it('blocks Back during provider work and retains an uncertain attempt for review', async () => {
    const next = vi.fn();
    render(<PaymentMethodStep data={{ amount: '10.50', paymentMethod: 'card' }} onNext={next} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pay with Card' }));
    await screen.findByRole('button', { name: 'Submit test card' });
    act(() => mocks.busy?.(true));
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    act(() => mocks.pending?.());
    expect(screen.getByText('Payment needs verification')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(next).not.toHaveBeenCalled();
    expect(mocks.process).not.toHaveBeenCalled();
  });

});
