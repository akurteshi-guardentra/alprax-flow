import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn(), confirm: vi.fn() }));
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn().mockResolvedValue(null) }));
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  CardElement: () => <div>Test card</div>,
  useStripe: () => ({ createPaymentMethod: mocks.create, confirmCardPayment: mocks.confirm }),
  useElements: () => ({ getElement: () => ({}) }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));
import { StripeCardPaymentWrapper } from '@/components/payment/StripeCardPayment';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ paymentMethod: { id: 'pm_test' } });
});
function setup() {
  const success = vi.fn(), pending = vi.fn(), error = vi.fn(), processing = vi.fn();
  render(<StripeCardPaymentWrapper clientSecret="test-only" amount={10} currency="usd"
    onSuccess={success} onPending={pending} onError={error} onProcessingChange={processing} />);
  const button = screen.getByRole('button', { name: 'Pay $10.00' });
  return { success, pending, error, processing, button };
}
it.each(['processing', 'requires_action', 'requires_payment_method', 'canceled'])('holds %s without offering another payment', async status => {
  mocks.confirm.mockResolvedValue({ paymentIntent: { status } });
  const state = setup();
  fireEvent.click(state.button);
  await waitFor(() => expect(state.pending).toHaveBeenCalledOnce());
  expect(state.success).not.toHaveBeenCalled();
  expect(state.error).not.toHaveBeenCalled();
  expect(screen.getByRole('button')).toBeDisabled();
});
it('holds a lost confirmation response and releases the busy indicator', async () => {
  mocks.confirm.mockRejectedValue(new Error('lost response'));
  const state = setup();
  fireEvent.click(state.button);
  await waitFor(() => expect(state.pending).toHaveBeenCalledOnce());
  expect(state.processing.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByRole('button')).toBeDisabled();
});
it('permits retry only when preparation failed before confirmation', async () => {
  mocks.create.mockRejectedValue(new Error('preparation failed'));
  const state = setup();
  fireEvent.click(state.button);
  await screen.findByText('Unable to prepare the card. Please try again.');
  expect(state.button).toBeEnabled();
  expect(mocks.confirm).not.toHaveBeenCalled();
});
it('blocks duplicate submissions before React updates and reports confirmed success once', async () => {
  mocks.confirm.mockResolvedValue({ paymentIntent: { status: 'succeeded' } });
  const state = setup();
  const form = state.button.closest('form')!;
  await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
  expect(mocks.confirm).toHaveBeenCalledOnce();
  expect(state.success).toHaveBeenCalledOnce();
  expect(state.pending).not.toHaveBeenCalled();
});
