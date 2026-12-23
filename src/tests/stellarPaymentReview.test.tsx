import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ owner: 'a' as string | null, quote: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: false }) }));
vi.mock('@stellar/stellar-sdk', () => ({ StrKey: { isValidEd25519PublicKey: (key: string) => key === 'recipient' } }));
vi.mock('@/services/stellar/enhanced-transaction', () => ({ EnhancedStellarTransaction: class { getFeeQuote = mocks.quote; } }));
import { StellarPaymentReview } from '@/components/transaction/StellarPaymentReview';
afterEach(() => { cleanup(); mocks.owner = 'a'; mocks.quote.mockReset(); });
function fill(amount = '1.0000001') {
  fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'recipient' } });
  fireEvent.change(screen.getByLabelText('Amount in test XLM'), { target: { value: amount } });
}
it('reviews exact fee and total without a send action', async () => {
  mocks.quote.mockResolvedValue({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' });
  render(<StellarPaymentReview source="source" />); fill();
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByText('Maximum total: 1.0000101 XLM')).toBeTruthy();
  expect(screen.getByText(/does not send/)).toBeTruthy();
});
it('rejects malformed amounts before fee lookup', async () => {
  render(<StellarPaymentReview source="source" />); fill('1e2');
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(mocks.quote).not.toHaveBeenCalled();
});
it.each(['edit', 'owner'])('discards quote after %s changes', async mode => {
  let finish!: (value: unknown) => void;
  mocks.quote.mockReturnValue(new Promise(r => { finish = r; }));
  const view = render(<StellarPaymentReview source="source" />); fill();
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  expect(mocks.quote).toHaveBeenCalledTimes(1);
  if (mode === 'edit') fill('2'); else { mocks.owner = 'b'; view.rerender(<StellarPaymentReview source="other" />); }
  await act(async () => { finish({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' }); });
  expect(screen.queryByLabelText('Payment summary')).toBeNull();
});

it('clears a completed review when only the selected wallet changes', async () => {
  mocks.quote.mockResolvedValue({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' });
  const view = render(<StellarPaymentReview source="source" />); fill();
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByLabelText('Payment summary')).toBeTruthy();
  view.rerender(<StellarPaymentReview source="other" />);
  expect(screen.queryByLabelText('Payment summary')).toBeNull();
  expect((screen.getByLabelText('Recipient address') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('Amount in test XLM') as HTMLInputElement).value).toBe('');
  view.rerender(<StellarPaymentReview source="source" />);
  expect(screen.queryByLabelText('Payment summary')).toBeNull();
});

it.each(['resolve', 'reject'])('old quote %s cannot replace a newer review', async outcome => {
  let resolveOld!: (value: unknown) => void;
  let rejectOld!: (reason: Error) => void;
  mocks.quote.mockReturnValueOnce(new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
    .mockResolvedValueOnce({ maxFeeStroops: '200', maxFeeXlm: '0.0000200' });
  render(<StellarPaymentReview source="source" />); fill('1');
  fireEvent.click(screen.getByRole('button'));
  fill('2');
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(mocks.quote).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Maximum total: 2.0000200 XLM')).toBeTruthy();
  await act(async () => {
    if (outcome === 'resolve') resolveOld({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' });
    else rejectOld(new Error('private transport details'));
  });
  expect(screen.getByText('Maximum total: 2.0000200 XLM')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('confirms exactly the displayed review once and directs ambiguous results to recovery', async () => {
  mocks.quote.mockResolvedValue({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' });
  const submit = vi.fn().mockRejectedValue(new Error('private timeout'));
  render(<StellarPaymentReview source="source" submitPayment={submit} />); fill('2');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Review fee and total' })); });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirm test payment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm test payment' }));
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({ ownerId: 'a', source: 'source', destination: 'recipient', amount: '2', maxFeeStroops: '100' });
  expect(Object.isFrozen(submit.mock.calls[0][0])).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('Check payment status');
  expect(screen.queryByText('private timeout')).toBeNull();
});

it.each(['edit', 'wallet', 'unmount'])('invalidates the adapter guard on %s and suppresses late results', async mode => {
  mocks.quote.mockResolvedValue({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' });
  let finish!: () => void;
  const submit = vi.fn().mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<StellarPaymentReview source="source" submitPayment={submit} />); fill('1');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Review fee and total' })); });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm test payment' }));
  const guard = submit.mock.calls[0][1];
  expect(() => guard()).not.toThrow();
  if (mode === 'edit') fill('3');
  else if (mode === 'wallet') view.rerender(<StellarPaymentReview source="other" submitPayment={submit} />);
  else view.unmount();
  expect(() => guard()).toThrow('Payment review changed');
  await act(async () => { finish(); });
  expect(screen.queryByText('Check payment status before starting another payment.')).toBeNull();
});
