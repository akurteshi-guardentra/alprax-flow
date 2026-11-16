import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ owner: 'a' as string | null, quote: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: false }) }));
vi.mock('stellar-sdk', () => ({ StrKey: { isValidEd25519PublicKey: (key: string) => key === 'recipient' } }));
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
