import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ owner: 'owner-a' as string | null, read: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: false }) }));
vi.mock('@/services/stellar/authenticated-wallet', () => ({ readAuthenticatedTestnetRecovery: mocks.read, browserWalletDependencies: (check: () => void) => ({ check }) }));
import { StellarRecoveryStatus } from '@/components/transaction/StellarRecoveryStatus';
const receipt = (status: string) => ({
  attempt: { hash: 'ab'.repeat(32), source: 'source-a', destination: 'G' + 'B'.repeat(55), amount: '1.0000001', network: 'Test SDF Network ; September 2015' },
  confirmation: { status, hash: 'ab'.repeat(32), ledger: status === 'unresolved' ? undefined : 42 },
});
afterEach(() => { cleanup(); mocks.read.mockReset(); mocks.owner = 'owner-a'; });
it.each(['confirmed', 'failed', 'unresolved'])('shows %s recovery outcome without sending', async status => {
  mocks.read.mockResolvedValue(receipt(status));
  render(<StellarRecoveryStatus source="source-a" />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.getByRole('status').textContent).toContain(status === 'confirmed' ? 'Payment confirmed' : status === 'failed' ? 'Payment failed' : 'Do not send again');
  if (status === 'unresolved') expect(screen.queryByRole('region', { name: 'Recovered payment details' })).toBeNull();
  else {
    const details = screen.getByRole('region', { name: 'Recovered payment details' });
    expect(details.textContent).toContain('1.0000001 XLM');
    expect(details.textContent).toContain('G' + 'B'.repeat(55));
    expect(details.textContent).toContain('ab'.repeat(32));
    expect(details.textContent).toContain('42');
    expect(details.textContent).toContain('Test funds only');
  }
});
it.each(['source', 'owner', 'logout'])('hides an existing receipt on %s change', async change => {
  mocks.read.mockResolvedValue(receipt('confirmed'));
  const view = render(<StellarRecoveryStatus source="source-a" />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(screen.queryByRole('region', { name: 'Recovered payment details' })).not.toBeNull();
  if (change === 'owner') mocks.owner = 'owner-b';
  if (change === 'logout') mocks.owner = null;
  view.rerender(<StellarRecoveryStatus source={change === 'source' ? 'source-b' : 'source-a'} />);
  expect(screen.queryByRole('region', { name: 'Recovered payment details' })).toBeNull();
});
it('removes the previous receipt while rechecking and after a failure', async () => {
  let reject!: (error: Error) => void;
  mocks.read.mockResolvedValueOnce(receipt('confirmed')).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  render(<StellarRecoveryStatus source="source-a" />);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.queryByRole('region', { name: 'Recovered payment details' })).toBeNull();
  await act(async () => { reject(new Error('private failure')); });
  expect(screen.queryByRole('region', { name: 'Recovered payment details' })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('unavailable');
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
