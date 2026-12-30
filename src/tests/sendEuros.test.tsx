import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const A = 'GDTQP4UKVLPZ65XT2FATWJ75ZHL5Q4CLWY7ULARHZHOQACEPBCHNT5ZF', B = 'GA5HNDTHIIY4TCAZ5FX77L7JOJFNZ5HPZKWE7C4BOHBNIEWQT2C7WZ23';
const HASH = 'ab'.repeat(32);
const m = vi.hoisted(() => ({ account: vi.fn(), limits: vi.fn(), send: vi.fn(), check: vi.fn(), insert: vi.fn(), rpc: vi.fn(), confirm: vi.fn() }));
vi.mock('@/lib/native/app-lock', () => ({ confirmOnDevice: m.confirm }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, loading: false }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: A }) }));
vi.mock('@/services/stellar/euro-client', () => ({ browserEuros: () => ({ readAccount: m.account, limits: m.limits, pay: m.send, check: m.check }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ insert: m.insert }), rpc: m.rpc } }));
import { CheckAndSend } from '@/components/app/CheckAndSend';
import { quoteEuros, sendEuros } from '@/lib/send-euros';

const order = { ownerId: 'owner', source: A, destination: B, cents: 1005 };
const Arrived = () => <p>Receipt {useParams().id}</p>;
const show = (address: string | null = B) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/send-money']}><Routes>
    <Route path="/send-money" element={<CheckAndSend person={{ name: 'Arta K.', detail: 'Kosovo', address }} cents={1000} onBack={vi.fn()} />} />
    <Route path="/history/:id" element={<Arrived />} />
  </Routes></MemoryRouter></QueryClientProvider>);
/** The first press asks, the second one sends. */
const slide = async () => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Send €10.00' }));
  expect(m.send).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send €10.00' })); });
};
const limits = { block: null as string | null, paymentCents: 50000, dayCents: 100000, leftCents: 100000 };
beforeEach(() => {
  vi.resetAllMocks();
  m.confirm.mockResolvedValue(true);
  m.limits.mockResolvedValue(limits);
  m.account.mockResolvedValue({ euros: 100_0000000n, sequence: '1' });
  m.check.mockResolvedValue(null);
  m.insert.mockResolvedValue({ error: null });
  m.rpc.mockResolvedValue({ data: null, error: null });
});
afterEach(cleanup);

it('checks both accounts and the limits before anything is sent', async () => {
  const quote = (over = {}) => quoteEuros({ ...order, ...over });
  expect(await quote()).toEqual({ kind: 'ready' });
  expect(await quote({ cents: 10000 })).toEqual({ kind: 'ready' });
  expect(await quote({ cents: 10001 })).toEqual({ kind: 'too-little' });
  expect(await quote({ destination: A })).toEqual({ kind: 'cannot-receive' });
  m.limits.mockResolvedValue({ ...limits, paymentCents: 1000 });
  expect(await quote()).toEqual({ kind: 'refused', reason: 'payment-limit', cents: 1000 });
  m.limits.mockResolvedValue({ ...limits, leftCents: 0 });
  expect(await quote()).toEqual({ kind: 'refused', reason: 'day-limit', cents: 0 });
  m.limits.mockResolvedValue({ ...limits, block: 'stopped' });
  expect(await quote()).toEqual({ kind: 'refused', reason: 'stopped' });
  m.limits.mockResolvedValue(limits);
  m.account.mockImplementation(async (id: string) => (id === B ? null : { euros: 100_0000000n }));
  expect(await quote()).toEqual({ kind: 'cannot-receive' });
  m.account.mockRejectedValue(new Error('offline'));
  await expect(quote()).rejects.toThrow();
});

it('settles an earlier payment first, so that a new one like it is really sent', async () => {
  const saved = (kind: string, destination = B) => ({ attempt: { destination, amount: '10.00' }, outcome: { kind, hash: HASH } });
  m.check.mockResolvedValueOnce(saved('checking'));
  expect(await quoteEuros(order)).toEqual({ kind: 'refused', reason: 'waiting' });
  m.check.mockResolvedValueOnce(saved('not-sent'));
  expect(await quoteEuros(order)).toEqual({ kind: 'ready' });
  m.check.mockResolvedValueOnce(saved('arrived'));
  show();
  expect(await screen.findByText('Your earlier payment arrived')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('You already sent them €10.00.');
  m.send.mockResolvedValue({ kind: 'arrived', hash: 'cd'.repeat(32) });
  await slide();
  await waitFor(() => expect(m.send).toHaveBeenCalledOnce());
  cleanup();
  m.check.mockResolvedValueOnce(saved('arrived', A));
  show();
  expect(await screen.findByText('You sent €10.00 to someone else. This is a new payment.')).toBeInTheDocument();
});

it('keeps the earlier payment until the person can be told about it', async () => {
  // Like the real one: it answers once and then forgets.
  m.check.mockResolvedValueOnce({ attempt: { destination: B, amount: '10.00' }, outcome: { kind: 'arrived', hash: HASH } });
  const told = { kind: 'ready', arrived: { cents: 1000, to: 'same-person' } };
  m.limits.mockRejectedValueOnce(new Error('down'));
  await expect(quoteEuros(order)).rejects.toThrow();
  expect((await quoteEuros({ ...order, cents: 10001 })).kind).toBe('too-little');
  m.limits.mockResolvedValueOnce({ ...limits, leftCents: 0 });
  expect((await quoteEuros(order)).kind).toBe('refused');
  expect(m.check).not.toHaveBeenCalled();
  expect(await quoteEuros(order)).toEqual(told);
});

it('checks instead of guessing when sending breaks off, and never sends again by itself', async () => {
  const send = () => sendEuros(order, () => {}, new AbortController().signal);
  const saved = (destination: string, outcome: object) => ({ attempt: { destination, amount: '10.05' }, outcome });
  m.send.mockRejectedValue(new Error('lost'));
  m.check.mockResolvedValueOnce(null); expect((await send()).kind).toBe('stopped');
  m.check.mockRejectedValueOnce(new Error('offline')); expect((await send()).kind).toBe('checking');
  m.check.mockResolvedValueOnce(saved(B, { kind: 'checking' })); expect((await send()).kind).toBe('checking');
  m.check.mockResolvedValueOnce(saved(B, { kind: 'arrived', hash: HASH })); expect(await send()).toEqual({ kind: 'arrived', hash: HASH });
  // An older payment to someone else must not look like this one.
  m.check.mockResolvedValueOnce(saved(A, { kind: 'arrived', hash: HASH })); expect((await send()).kind).toBe('not-sent');
  expect(m.send).toHaveBeenCalledTimes(5);
});

it('sends once, remembers the name and opens the receipt', async () => {
  m.send.mockResolvedValue({ kind: 'arrived', hash: HASH });
  show(); await slide();
  await waitFor(() => expect(screen.getByText(`Receipt ${HASH}`)).toBeInTheDocument());
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.send.mock.calls[0][0]).toEqual({ ownerId: 'owner', source: A, destination: B, amount: '10.00' });
  expect(m.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ user_id: 'owner', amount: 10, from_asset: 'EUR', stellar_tx_hash: HASH, transaction_type: 'payment', recipient_name: 'Arta K.', recipient_country: 'Kosovo' }));
});

it('still opens the receipt when the name cannot be saved', async () => {
  m.send.mockResolvedValue({ kind: 'arrived', hash: HASH });
  m.insert.mockRejectedValue(new Error('down'));
  show(); await slide();
  await waitFor(() => expect(screen.getByText(`Receipt ${HASH}`)).toBeInTheDocument());
});

it('offers no second send while the outcome is unknown', async () => {
  m.send.mockResolvedValue({ kind: 'checking' });
  show(); await slide();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("Please don't send it again"));
  expect(screen.queryByRole('button', { name: /^Send/ })).not.toBeInTheDocument();
  m.check.mockResolvedValue({ attempt: { destination: B, amount: '10.00' }, outcome: { kind: 'arrived', hash: HASH } });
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

it('does not send without an address or while the check fails', async () => {
  show(null);
  expect(screen.getByRole('status')).toHaveTextContent("We can't send to them yet");
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
  cleanup();
  m.limits.mockRejectedValue(new Error('down'));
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

it('says why the server refused, and lets the person try again', async () => {
  m.send.mockResolvedValue({ kind: 'refused', reason: 'waiting' });
  show(); await slide();
  expect(await screen.findByText('Not sent yet')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeEnabled());
});

it('names the limit before anything is sent', async () => {
  m.limits.mockResolvedValue({ ...limits, leftCents: 250 });
  show();
  expect(await screen.findByText('You can still send €2.50 today.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeDisabled();
});

it('sends nothing when the phone does not know the person, who can try again', async () => {
  m.confirm.mockResolvedValue(false);
  show(); await slide();
  await waitFor(() => expect(m.confirm).toHaveBeenCalledWith('Send €10.00'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send €10.00' })).toBeEnabled());
  expect(m.send).not.toHaveBeenCalled();
});
