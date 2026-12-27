import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const A = 'GDTQP4UKVLPZ65XT2FATWJ75ZHL5Q4CLWY7ULARHZHOQACEPBCHNT5ZF', B = 'GA5HNDTHIIY4TCAZ5FX77L7JOJFNZ5HPZKWE7C4BOHBNIEWQT2C7WZ23';
const HASH = 'ab'.repeat(32);
const m = vi.hoisted(() => ({ account: vi.fn(), rates: vi.fn(), send: vi.fn(), check: vi.fn(), insert: vi.fn(), rpc: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, loading: false }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: A }) }));
vi.mock('@/lib/stellar/read-account', () => ({ readAccount: m.account }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ getExchangeRates: m.rates }));
vi.mock('@/services/stellar/enhanced-transaction', () => ({ EnhancedStellarTransaction: class { getFeeQuote = async () => ({ maxFeeStroops: '100', maxFeeXlm: '0.0000100' }); } }));
vi.mock('@/services/stellar/test-payments', () => ({ sendTestPayment: m.send, checkTestPayment: m.check }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ insert: m.insert }), rpc: m.rpc } }));
import { CheckAndSend } from '@/components/app/CheckAndSend';
import { quoteTestMoney, sendTestMoney } from '@/services/stellar/send-test-money';

const order = { ownerId: 'owner', source: A, destination: B, cents: 1000, currency: 'EUR' as const };
const quote = { kind: 'ready' as const, amount: '40.0000000', maxFeeStroops: '100', fee: 0.0000025 };
const holding = (balance: string, subentry_count = 0) => ({ subentry_count, balances: [{ asset_type: 'native', balance, selling_liabilities: '0.0000000' }] });
const Arrived = () => <p>Receipt {useParams().id}</p>;
const show = (address: string | null = B) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/send-money']}><Routes>
    <Route path="/send-money" element={<CheckAndSend person={{ name: 'Arta K.', detail: 'Kosovo', address }} cents={1000} currency="EUR" onBack={vi.fn()} />} />
    <Route path="/history/:id" element={<Arrived />} />
  </Routes></MemoryRouter></QueryClientProvider>);
/** The first press asks, the second one sends. */
const slide = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Send €10.00' }));
  expect(m.send).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send €10.00' })); });
};
beforeEach(() => {
  vi.resetAllMocks();
  m.rates.mockResolvedValue({ EUR: 0.25, USD: 0.3, GBP: 0.2 });
  m.account.mockResolvedValue(holding('100.0000000'));
  m.insert.mockResolvedValue({ error: null });
  m.rpc.mockResolvedValue({ data: null, error: null });
});
afterEach(cleanup);

it('turns everyday money into an exact amount at the current rate', async () => {
  expect(await quoteTestMoney(order)).toMatchObject({ kind: 'ready', amount: '40.0000000', maxFeeStroops: '100' });
  expect(await quoteTestMoney({ ...order, cents: 1, currency: 'USD' })).toMatchObject({ amount: '0.0333333' });
});

it('counts the fee and the part of the balance that is locked', async () => {
  m.account.mockResolvedValue(holding('41.0000100'));
  expect((await quoteTestMoney(order)).kind).toBe('ready');
  m.account.mockResolvedValue(holding('41.0000099'));
  expect((await quoteTestMoney(order)).kind).toBe('too-little');
  m.account.mockResolvedValue(holding('41.0000100', 1));
  expect((await quoteTestMoney(order)).kind).toBe('too-little');
});

it('tells an account that is not there from one it could not read, and never pays yourself', async () => {
  const fail = (status: number) => m.account.mockImplementation(async (key: string) => {
    if (key === B) throw Object.assign(new Error('x'), { response: { status } });
    return holding('100.0000000');
  });
  fail(404); expect((await quoteTestMoney(order)).kind).toBe('cannot-receive');
  fail(503); await expect(quoteTestMoney(order)).rejects.toThrow();
  expect((await quoteTestMoney({ ...order, destination: A })).kind).toBe('cannot-receive');
});

const send = () => sendTestMoney(order, quote, () => {}, new AbortController().signal);
it.each([
  [{ status: 'confirmed', previous: false, hash: HASH }, 'arrived'],
  [{ status: 'failed', previous: false }, 'not-sent'],
  [{ status: 'not-sent', previous: false }, 'not-sent'],
  [{ status: 'confirmed', previous: true, hash: HASH }, 'not-sent'],
  [{ status: 'absent', open: true, previous: true }, 'wait'],
  [{ status: 'absent', open: false, previous: true }, 'not-sent'],
  [{ status: 'unresolved', previous: false }, 'checking'],
  [{ status: 'unresolved', previous: true }, 'checking'],
])('reads the answer %o as %s', async (answer, kind) => {
  m.send.mockResolvedValue(answer);
  expect((await send()).kind).toBe(kind);
  expect(m.check).not.toHaveBeenCalled();
});

it('checks instead of guessing when sending breaks off, and never sends again by itself', async () => {
  m.send.mockRejectedValue(new Error('lost'));
  const saved = (destination: string, confirmation: object) => ({ attempt: { destination, amount: '40' }, confirmation });
  m.check.mockResolvedValueOnce(null); expect((await send()).kind).toBe('stopped');
  m.check.mockRejectedValueOnce(new Error('offline')); expect((await send()).kind).toBe('checking');
  m.check.mockResolvedValueOnce(saved(B, { status: 'unresolved' })); expect((await send()).kind).toBe('checking');
  m.check.mockResolvedValueOnce(saved(B, { status: 'confirmed', hash: HASH })); expect(await send()).toEqual({ kind: 'arrived', hash: HASH });
  // An older payment to someone else must not look like this one.
  m.check.mockResolvedValueOnce(saved(A, { status: 'confirmed', hash: HASH })); expect((await send()).kind).toBe('not-sent');
  expect(m.send).toHaveBeenCalledTimes(5);
});

it('sends once, remembers the name and opens the receipt', async () => {
  m.send.mockResolvedValue({ status: 'confirmed', previous: false, hash: HASH });
  show(); await slide();
  await waitFor(() => expect(screen.getByText(`Receipt ${HASH}`)).toBeInTheDocument());
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.send.mock.calls[0][0]).toEqual({ ownerId: 'owner', source: A, destination: B, amount: '40.0000000', maxFeeStroops: '100' });
  expect(m.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ user_id: 'owner', stellar_tx_hash: HASH, transaction_type: 'payment', recipient_name: 'Arta K.', recipient_country: 'Kosovo' }));
});

it('still opens the receipt when the name cannot be saved', async () => {
  m.send.mockResolvedValue({ status: 'confirmed', previous: false, hash: HASH });
  m.insert.mockRejectedValue(new Error('down'));
  show(); await slide();
  await waitFor(() => expect(screen.getByText(`Receipt ${HASH}`)).toBeInTheDocument());
});

it('offers no second send while the outcome is unknown', async () => {
  m.send.mockResolvedValue({ status: 'unresolved', previous: false });
  show(); await slide();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("Please don't send it again"));
  expect(screen.queryByRole('button', { name: /^Send/ })).not.toBeInTheDocument();
  m.check.mockResolvedValue({ attempt: { destination: B, amount: '40.0000000' }, confirmation: { status: 'confirmed', hash: HASH } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })); });
  await waitFor(() => expect(screen.getByText(`Receipt ${HASH}`)).toBeInTheDocument());
  expect(m.send).toHaveBeenCalledOnce();
});

it('cannot be left or sent again while it is sending', async () => {
  m.send.mockReturnValue(new Promise(() => {}));
  show(); await slide();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Please keep this page open'));
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
});

it('does not send without an address or while the price is unknown', async () => {
  show(null);
  expect(screen.getByRole('status')).toHaveTextContent("We can't send to them yet");
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
  cleanup();
  m.rates.mockRejectedValue(new Error('down'));
  show();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Nothing was sent'), { timeout: 4000 });
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
});

it.each([['identity', 'Check your ID first'], ['paused', "You can't send money right now"], ['limit', "You can't send money right now"]])('does not let someone send who is blocked: %s', async (reason, title) => {
  m.rpc.mockResolvedValue({ data: reason, error: null });
  show();
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
  expect(document.body.textContent).not.toMatch(/launder|review|alert/i);
  expect(m.rpc).toHaveBeenCalledWith('my_sending_block');
});
