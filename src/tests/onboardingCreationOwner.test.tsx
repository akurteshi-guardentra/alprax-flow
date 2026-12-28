import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ owner: 'owner-a' as string | null, getUser: vi.fn(), isReady: vi.fn(), createAccount: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser } } }));
vi.mock('@/services/account/AbstractAccountService', () => ({ AbstractAccountService: { isReady: mocks.isReady, createAccount: mocks.createAccount } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/components/brand/AlpraxLogo', () => ({ AlpraxBrandHeader: () => null }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: {children: React.ReactNode}) => <div>{children}</div> }, AnimatePresence: ({ children }: {children: React.ReactNode}) => <>{children}</> }));
import { OnboardingFlow } from '@/components/onboarding/OnboardingFlow';
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function setup() {
  const complete = vi.fn(); const view = render(<StrictMode><OnboardingFlow onComplete={complete} /></StrictMode>);
  return { ...view, complete };
}
beforeEach(() => { vi.clearAllMocks(); mocks.owner = 'owner-a'; mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-a' } }, error: null }); mocks.isReady.mockResolvedValue(false); });
afterEach(cleanup);
describe('mounted onboarding creation scope', () => {
  it('prevents duplicate submit and reports only completed success', async () => {
    const pending = deferred<{accountId: string}>(); mocks.createAccount.mockReturnValue(pending.promise); setup();
    const button = screen.getByRole('button', { name: 'Get my account ready' }); fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(mocks.createAccount).toHaveBeenCalledTimes(1)); expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.createAccount).toHaveBeenCalledWith('owner-a', expect.any(Function));
    await act(async () => pending.resolve({ accountId: 'ALF-A' })); expect(mocks.success).toHaveBeenCalledTimes(1); expect(screen.getByText('Your account is ready.')).toBeTruthy();
  });
  it('unmount closes service predicate and suppresses late success', async () => {
    const pending = deferred<{accountId: string}>(); mocks.createAccount.mockReturnValue(pending.promise); const view = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Get my account ready' })); await waitFor(() => expect(mocks.createAccount).toHaveBeenCalled());
    const current = mocks.createAccount.mock.calls[0][1] as () => boolean; expect(current()).toBe(true); view.unmount(); expect(current()).toBe(false);
    await act(async () => pending.resolve({ accountId: 'ALF-A' })); expect(mocks.success).not.toHaveBeenCalled(); expect(view.complete).not.toHaveBeenCalled();
  });
  it('owner switch during existing-account read prevents creation and stale display', async () => {
    const pending = deferred<boolean>(); mocks.isReady.mockReturnValue(pending.promise); const view = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Get my account ready' })); await waitFor(() => expect(mocks.isReady).toHaveBeenCalled());
    mocks.owner = 'owner-b'; view.rerender(<StrictMode><OnboardingFlow onComplete={view.complete} /></StrictMode>);
    await act(async () => pending.resolve(false)); expect(mocks.createAccount).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Get my account ready' })).toBeEnabled(); expect(screen.queryByText('Your account is ready.')).toBeNull();
  });
  it('mismatched verified user fails before reading or creating wallet', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-b' } }, error: null }); setup(); fireEvent.click(screen.getByRole('button', { name: 'Get my account ready' }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled()); expect(mocks.isReady).not.toHaveBeenCalled(); expect(mocks.createAccount).not.toHaveBeenCalled();
  });
  it('is ready when only the balance or exchange rate could not be loaded', async () => {
    mocks.isReady.mockResolvedValueOnce(false).mockResolvedValue(true); mocks.createAccount.mockRejectedValue(new Error('rate')); setup();
    fireEvent.click(screen.getByRole('button', { name: 'Get my account ready' }));
    await waitFor(() => expect(screen.getByText('Your account is ready.')).toBeTruthy()); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('failure leaves creation retry available without showing completion', async () => {
    mocks.createAccount.mockRejectedValue(new Error('private provider failure detail')); setup(); fireEvent.click(screen.getByRole('button', { name: 'Get my account ready' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()); expect(mocks.success).not.toHaveBeenCalled(); expect(screen.queryByText('Your account is ready.')).toBeNull();
    expect(screen.queryByText('private provider failure detail')).toBeNull();
  });
});
