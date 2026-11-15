import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ owner: 'owner-a' as string | null, read: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: false }) }));
vi.mock('@/services/stellar/authenticated-wallet', () => ({ readAuthenticatedTestnetRecovery: mocks.read, browserWalletDependencies: (check: () => void) => ({ check }) }));
import { StellarRecoveryStatus } from '@/components/transaction/StellarRecoveryStatus';
afterEach(() => { cleanup(); mocks.read.mockReset(); mocks.owner = 'owner-a'; });
it.each(['confirmed', 'failed', 'unresolved'])('shows %s recovery outcome without sending', async status => {
  mocks.read.mockResolvedValue({ confirmation: { status } });
  render(<StellarRecoveryStatus source="source-a" />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByRole('status').textContent).toContain(status === 'confirmed' ? 'Payment confirmed' : status === 'failed' ? 'Payment failed' : 'Do not send again');
});
it('rejects old account completion and prevents duplicate reads', async () => {
  let resolve!: (value: unknown) => void;
  mocks.read.mockReturnValue(new Promise(r => { resolve = r; }));
  const view = render(<StellarRecoveryStatus source="source-a" />);
  fireEvent.click(screen.getByRole('button')); fireEvent.click(screen.getByRole('button'));
  expect(mocks.read).toHaveBeenCalledTimes(1);
  mocks.owner = 'owner-b'; view.rerender(<StellarRecoveryStatus source="source-b" />);
  await act(async () => { resolve({ confirmation: { status: 'confirmed' } }); });
  expect(screen.queryByRole('status')).toBeNull();
});
it('shows honest empty and error states', async () => {
  mocks.read.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('private details'));
  render(<StellarRecoveryStatus source="source-a" />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByRole('status').textContent).toContain('on this browser');
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByRole('status').textContent).toContain('Do not send again');
  expect(screen.getByRole('status').textContent).not.toContain('private details');
});
