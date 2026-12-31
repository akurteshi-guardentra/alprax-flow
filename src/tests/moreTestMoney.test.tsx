import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ balance: 12.5, topUp: vi.fn(), navigate: vi.fn(), success: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'ana' } }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: 'GANA' }) }));
vi.mock('@/hooks/useUserAccount', () => ({ useUserAccount: () => ({ account: { balance: m.balance } }) }));
vi.mock('@/services/stellar/euro-client', () => ({ browserEuros: () => ({ topUp: m.topUp }) }));
vi.mock('sonner', () => ({ toast: { success: m.success } }));
vi.mock('react-router-dom', async load => ({ ...await load<typeof import('react-router-dom')>(), useNavigate: () => m.navigate }));
import { MoreTestMoney } from '@/components/app/MoreTestMoney';

const read = vi.fn(async (): Promise<number> => 1);
const Balance = () => { useQuery({ queryKey: ['user-account', 'ana'], queryFn: read }); return null; };
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Balance /><MoreTestMoney /></MemoryRouter></QueryClientProvider>);
beforeEach(() => { vi.clearAllMocks(); m.balance = 12.5; });

it('gets more test money once, also after a double tap', async () => {
  m.topUp.mockResolvedValue(null);
  show();
  const button = screen.getByRole('button', { name: 'Get more test money' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(m.navigate).toHaveBeenCalledWith('/dashboard'));
  expect(m.topUp.mock.calls).toEqual([['ana', 'GANA']]);
  expect(m.success).toHaveBeenCalled();
});

it('goes Home only once the new balance is read', async () => {
  m.topUp.mockResolvedValue(null);
  show();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  let done = (_: number) => {};
  read.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Get more test money' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(m.navigate).not.toHaveBeenCalled();
  done(250);
  await waitFor(() => expect(m.navigate).toHaveBeenCalledWith('/dashboard'));
});

it('says so when nothing came, and lets the person try again', async () => {
  m.topUp.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('stopped');
  show();
  for (const tries of [1, 2]) {
    fireEvent.click(await screen.findByRole('button', { name: 'Get more test money' }));
    await waitFor(() => expect(m.topUp).toHaveBeenCalledTimes(tries));
    expect(await screen.findByRole('alert')).toHaveTextContent('You got no test money.');
  }
  expect(m.navigate).not.toHaveBeenCalled();
});

it('offers nothing to someone who has enough', () => {
  m.balance = 50;
  show();
  expect(screen.queryByRole('button', { name: 'Get more test money' })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Once you have less than');
});
