import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ state: vi.fn(), quote: vi.fn(), send: vi.fn(), resume: vi.fn() }));
vi.mock('@/lib/native/app-lock', () => ({ confirmOnDevice: async () => true }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, loading: false }) }));
vi.mock('@/services/real-money/client', () => ({ browserRealMoney: () => m }));
import RealMoney from '@/pages/RealMoney';

const A = 'GDTQP4UKVLPZ65XT2FATWJ75ZHL5Q4CLWY7ULARHZHOQACEPBCHNT5ZF', B = 'GA5HNDTHIIY4TCAZ5FX77L7JOJFNZ5HPZKWE7C4BOHBNIEWQT2C7WZ23';
const ready = { open: true, slot: 1, ready: true, wallet: A, other: B, treasury: A, treasuryXlm: '80.0000000', euros: '100000000',
  paymentCents: 500, dayLeftCents: 2000, buyLeftCents: 1000, returnTo: null, payments: [{ kind: 'buy', out: false, hash: 'ab', cents: 1000, xlm: '40.0000000', state: 'confirmed', at: '2026-12-30T10:00:00Z' }] };
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RealMoney /></MemoryRouter></QueryClientProvider>);
const choose = async (name: string, amount: string) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  fireEvent.change(screen.getByLabelText('Euros'), { target: { value: amount } });
};
const twice = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button); fireEvent.click(button);
};
beforeEach(() => { vi.resetAllMocks(); m.state.mockResolvedValue(ready); m.resume.mockResolvedValue(null); m.quote.mockResolvedValue({ xlm: '0.0000000' }); });
afterEach(cleanup);

it('sends only after the amount, the check and a second press', async () => {
  m.send.mockResolvedValue({ kind: 'done', hash: 'cd' });
  show();
  await choose('Send to your other account', '5.01');
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Euros'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('This is real money')).toBeInTheDocument();
  expect(screen.getByText('GA5H…WZ23')).toBeInTheDocument();
  expect(m.send).not.toHaveBeenCalled();
  await twice('Send to your other account');
  expect(await screen.findByText('This is done')).toBeInTheDocument();
  expect(m.send.mock.calls).toEqual([['owner', 'pay', 500, { xlm: '0.0000000', other: B }]]);
});

it('shows what buying costs, and why it was refused', async () => {
  m.quote.mockResolvedValue({ xlm: '4.0400000' });
  m.send.mockResolvedValue({ kind: 'refused', reason: 'retry' });
  show();
  await choose('Buy euros', '1');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('4.04 XLM')).toBeInTheDocument();
  await twice('Buy euros');
  expect(await screen.findByText('The price moved. Nothing was sent. Look at it again.')).toBeInTheDocument();
});

it('offers no new payment while an earlier one is open', async () => {
  m.resume.mockResolvedValueOnce({ kind: 'checking' }).mockResolvedValue({ kind: 'done', hash: 'cd' });
  show();
  expect(await screen.findByText("It may still go through. Don't start another one.")).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send to your other account' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText('This is done')).toBeInTheDocument();
});

it('shows a stranger and a closed test nothing to press', async () => {
  m.state.mockRejectedValue(Object.assign(new Error('no'), { reason: 'not-yours' }));
  show();
  expect(await screen.findByText("This account can't use it", {}, { timeout: 4000 })).toBeInTheDocument();
  cleanup();
  m.state.mockResolvedValue({ ...ready, open: false });
  show();
  expect(await screen.findByText('The real-money test is switched off')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Send|Buy|Change/ })).toBeNull();
});

it('asks for XLM before an account can be set up', async () => {
  m.state.mockResolvedValue({ ...ready, ready: false, wallet: null, other: null, euros: null, treasuryXlm: '0.0000000', payments: [] });
  show();
  expect(await screen.findByText("Alprax's account needs XLM first")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Set up this account' })).toBeDisabled();
});
