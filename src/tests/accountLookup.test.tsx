import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentConfirmation } from '@/components/payment/PaymentConfirmation';
import { accountExists, ACCOUNT_LOOKUP_UNAVAILABLE } from '@/lib/stellar/account-lookup';
import { EnhancedPaymentService } from '@/services/EnhancedPaymentService';
import { EnhancedStellarTransaction } from '@/services/stellar/enhanced-transaction';
import { sendPayment } from '@/services/stellar/payment';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), fund: vi.fn(), fetch: vi.fn(), from: vi.fn(), logError: vi.fn(), showError: vi.fn(),
}));
vi.mock('@/lib/stellar/config', () => ({
  server: { loadAccount: mocks.load }, networkPassphrase: 'synthetic', horizonUrl: 'synthetic', getBaseFee: vi.fn(),
}));
vi.mock('@/lib/stellar/payment', () => ({ fundTestAccount: mocks.fund, sendPayment: vi.fn() }));
vi.mock('@/lib/stellar/account', () => ({ getAccount: async () => ({ publicKey: 'sender' }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) }, from: mocks.from },
}));
vi.mock('@/services/TransactionQueueService', () => ({ TransactionQueueService: {} }));
vi.mock('@/services/PaymentErrorService', () => ({
  PaymentErrorService: { logError: mocks.logError, showUserFriendlyError: mocks.showError },
}));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const address = 'G' + 'A'.repeat(55);
const notFound = Object.assign(new Error('Not Found'), { response: { status: 404 } });
const failures: [string, unknown][] = [
  ['a dropped connection', new TypeError('fetch failed')],
  ['a rate limit', Object.assign(new Error('Too Many Requests'), { response: { status: 429 } })],
  ['a server error', Object.assign(new Error('Bad Gateway'), { response: { status: 502 } })],
  ['a rejection without an error', undefined],
];
const sender = { balances: [{ asset_type: 'native', balance: '100' }] };
/** The sender always loads; the recipient lookup fails with the given error. */
const recipientFails = (error: unknown) => mocks.load.mockImplementation(async (key: string) => {
  if (key === 'sender') return sender;
  throw error;
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('accountExists', () => {
  it('reports accounts Horizon found or answered 404 for', async () => {
    mocks.load.mockResolvedValueOnce(sender);
    expect(await accountExists(address)).toBe(true);
    mocks.load.mockRejectedValueOnce(notFound);
    expect(await accountExists(address)).toBe(false);
  });
  it.each(failures)('rejects after %s', async (_name, error) => {
    mocks.load.mockRejectedValueOnce(error);
    await expect(accountExists(address)).rejects.toThrow(ACCOUNT_LOOKUP_UNAVAILABLE);
  });
});

describe('payment confirmation', () => {
  const show = () => {
    render(<PaymentConfirmation recipient={{ name: 'Recipient', stellar_address: address }}
      amount="1" currency="USD" xlmAmount="1" memo="memo" onConfirm={vi.fn()} onBack={vi.fn()} />);
  };
  it.each(failures)('offers a retry, not activation or sending, after %s', async (_name, error) => {
    mocks.load.mockRejectedValueOnce(error).mockResolvedValueOnce(sender);
    show();
    expect(await screen.findByText(ACCOUNT_LOOKUP_UNAVAILABLE)).toBeInTheDocument();
    expect(screen.queryByText(/activat/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send Payment' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send Payment' })).toBeEnabled());
    expect(mocks.fund).not.toHaveBeenCalled();
  });
  it('still offers activation when the account does not exist', async () => {
    mocks.load.mockRejectedValueOnce(notFound);
    show();
    expect(await screen.findByRole('button', { name: 'Activate Account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activate Account First' })).toBeDisabled();
  });
});

describe('payment services', () => {
  it.each(failures)('do not call the recipient missing after %s', async (_name, error) => {
    recipientFails(error);
    const result = await EnhancedPaymentService.executePayment({ destinationAddress: address, amount: '1' });
    expect(result).toEqual({ success: false, error: ACCOUNT_LOOKUP_UNAVAILABLE });
    expect(mocks.showError).toHaveBeenCalledWith('network', ACCOUNT_LOOKUP_UNAVAILABLE);
    const checked = await new EnhancedStellarTransaction().validateTransaction({
      source: 'sender', destination: address, amount: '1', maxFeeStroops: '100',
    });
    expect(checked).toEqual({ valid: false, errors: ["Couldn't check the destination account"] });
  });
  it('report a recipient that does not exist', async () => {
    recipientFails(notFound);
    const result = await EnhancedPaymentService.executePayment({ destinationAddress: address, amount: '1' });
    expect(result.error).toBe('Recipient account does not exist on the Stellar network');
    expect(mocks.showError).toHaveBeenCalledWith('validation', result.error);
  });
  it('do not fund the recipient or record a payment after a failed lookup', async () => {
    mocks.load.mockRejectedValue(new TypeError('fetch failed'));
    const { Keypair } = await import('@stellar/stellar-sdk');
    const result = await sendPayment({
      sourceSecretKey: Keypair.random().secret(), destinationPublicKey: address, amount: '1',
    });
    expect(result).toMatchObject({ successful: false, error: ACCOUNT_LOOKUP_UNAVAILABLE });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
