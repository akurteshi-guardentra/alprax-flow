import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ state: {} as Record<string, unknown>, testPayments: { testPaymentsEnabled: false } }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => mocks.state }));
vi.mock('@/components/transaction/StellarRecoveryStatus', () => ({ StellarRecoveryStatus: () => null }));
vi.mock('@/components/transaction/StellarPaymentReview', () => ({ StellarPaymentReview: () => null }));
vi.mock('@/services/stellar/test-payments', () => mocks.testPayments);
vi.mock('@stellar/stellar-sdk', () => ({ StrKey: { isValidEd25519PublicKey: (key: string) => key === 'address-a' } }));
import Wallet from '@/pages/Wallet';
afterEach(cleanup);
function show(balance: string | null, account = 'address-a') {
  mocks.state = { publicKey: 'address-a', accountData: balance === null ? null : { account_id: account, balances: [{ asset_type: 'native', balance }] }, isLoading: false, balanceUnavailable: false, refreshBalance: vi.fn() };
  return render(<MemoryRouter><Wallet /></MemoryRouter>);
}
it('shows exact XLM balance with a Receive link and disabled Send', () => {
  show('12.3456789');
  expect(screen.getByText('12.3456789 XLM')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Receive test XLM' }).getAttribute('href')).toBe('/receive-money');
  expect((screen.getByRole('button', { name: 'Send unavailable' }) as HTMLButtonElement).disabled).toBe(true);
});
it.each([null, 'NaN', '-1', '1.12345678'])('does not fabricate a balance for %s', value => {
  show(value); expect(screen.getByText('Balance unavailable')).toBeTruthy();
});
it('does not show a different account balance', () => {
  show('99', 'address-b'); expect(screen.queryByText('99 XLM')).toBeNull();
});
it('removes the address and balance when the owner disappears', () => {
  const view = show('3'); mocks.state = { isLoading: false };
  view.rerender(<MemoryRouter><Wallet /></MemoryRouter>);
  expect(screen.queryByText('3 XLM')).toBeNull();
  expect(screen.queryByText('address-a')).toBeNull();
});
