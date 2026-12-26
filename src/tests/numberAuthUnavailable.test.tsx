import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(() => { throw new Error('Unexpected database access'); }),
  auth: vi.fn(() => { throw new Error('Unexpected authentication access'); }),
  invoke: vi.fn(() => { throw new Error('Unexpected function access'); }),
  navigate: vi.fn(), consumeNext: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: mocks.from,
  auth: { signInWithPassword: mocks.auth, getSession: mocks.auth },
  functions: { invoke: mocks.invoke },
} }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/lib/next-redirect', () => ({ consumeNextOr: mocks.consumeNext }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real client forbidden'); });
import { useLogin } from '@/hooks/useLogin';
import { NumberAuthForm } from '@/components/auth/NumberAuthForm';

const wrapper = ({ children }: { children: React.ReactNode }) => <StrictMode>{children}</StrictMode>;
function expectNoAuthentication() {
  for (const spy of [mocks.from, mocks.auth, mocks.invoke, mocks.navigate, mocks.consumeNext, mocks.success]) {
    expect(spy).not.toHaveBeenCalled();
  }
  expect(fetch).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('number authentication containment', () => {
  it.each(['123456', '', 'invalid', '000000'])('rejects direct submission %j without authentication effects', async code => {
    const { result } = renderHook(useLogin, { wrapper });
    await act(async () => { await result.current.handleNumberSubmit(code); });
    expect(mocks.error).toHaveBeenCalledWith('Number authentication is unavailable. Sign in with email and password.');
    expect(result.current.isLoading).toBe(false);
    expect(result.current.showTwoFactor).toBe(false);
    expectNoAuthentication();
  });
  it('keeps retained handlers unavailable after unmount', async () => {
    const { result, unmount } = renderHook(useLogin, { wrapper });
    const submit = result.current.handleNumberSubmit;
    unmount();
    await submit('123456');
    await submit('123456');
    expect(mocks.error).toHaveBeenCalledTimes(2);
    expectNoAuthentication();
  });
  it('shows only unavailable information and a working back action, including loading rerenders', () => {
    const submit = vi.fn();
    const back = vi.fn();
    const { container, rerender } = render(<NumberAuthForm onSubmit={submit} isLoading={false} onBack={back} />, { wrapper });
    expect(screen.getByRole('status')).toHaveTextContent('Number authentication unavailable');
    expect(container.querySelector('input, form, button[type="submit"]')).toBeNull();
    rerender(<NumberAuthForm onSubmit={submit} isLoading onBack={back} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to login options' }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expectNoAuthentication();
  });
  it('can open and close the unavailable option without authentication work', () => {
    const { result } = renderHook(useLogin, { wrapper });
    act(() => result.current.handleNumberAuth());
    expect(result.current.showNumberAuth).toBe(true);
    act(() => result.current.setShowNumberAuth(false));
    expect(result.current.showNumberAuth).toBe(false);
    expectNoAuthentication();
  });
});
