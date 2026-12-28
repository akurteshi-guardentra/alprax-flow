import { StrictMode, type FormEvent, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  handleLogin: vi.fn(), navigate: vi.fn(), refresh: vi.fn(), consumeNext: vi.fn(),
  reset: vi.fn(), cancel: vi.fn(), challenge: false, captured: undefined as undefined | ((event: FormEvent) => Promise<void>),
}));
vi.mock('@/hooks/useLogin', () => ({ useLogin: () => ({ email: 'fixture@example.invalid', showTwoFactor: mocks.challenge, showNumberAuth: false, handleLogin: mocks.handleLogin, cancelTwoFactor: mocks.cancel }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ refreshSession: mocks.refresh }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { resetPasswordForEmail: mocks.reset } } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real client forbidden'); });
vi.mock('@/lib/next-redirect', () => ({ consumeNextOr: mocks.consumeNext }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }));
vi.mock('@/components/layout/UnifiedLayout', () => ({ UnifiedLayout: ({ children, onBack }: { children: ReactNode; onBack: () => void }) => <div><button onClick={onBack}>Back</button>{children}</div> }));
vi.mock('@/components/auth/LoginForm', () => ({ LoginForm: ({ onSubmit }: { onSubmit: (event: FormEvent) => Promise<void> }) => {
  mocks.captured = onSubmit;
  return <form aria-label="Login fixture" onSubmit={onSubmit}><button type="submit">Sign in</button></form>;
} }));
vi.mock('@/components/auth/TwoFactorForm', () => ({ TwoFactorForm: () => <p>Challenge fixture</p> }));
vi.mock('@/components/auth/NumberAuthForm', () => ({ NumberAuthForm: () => null }));
import Login from '@/pages/Login';
const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function noContinuation() {
  expect(mocks.refresh).not.toHaveBeenCalled(); expect(mocks.navigate).not.toHaveBeenCalled();
  expect(mocks.consumeNext).not.toHaveBeenCalled(); expect(mocks.reset).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.challenge = false; mocks.captured = undefined;
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('passes the hook handler directly and adds no continuation after a delayed caught failure', async () => {
  const pending = deferred(); mocks.handleLogin.mockImplementation((event: FormEvent) => { event.preventDefault(); return pending.promise; });
  render(<Login />, { wrapper });
  expect(mocks.captured).toBe(mocks.handleLogin);
  fireEvent.submit(screen.getByRole('form'));
  expect(mocks.handleLogin).toHaveBeenCalledTimes(1); noContinuation();
  await act(async () => { pending.resolve(); await pending.promise; }); noContinuation();
});
it('does not navigate using stale flags when the hook changes to a pending challenge', async () => {
  const pending = deferred(); mocks.handleLogin.mockImplementation((event: FormEvent) => { event.preventDefault(); return pending.promise; });
  const view = render(<Login />, { wrapper }); fireEvent.submit(screen.getByRole('form'));
  mocks.challenge = true; view.rerender(<Login />);
  expect(screen.getByText('Challenge fixture')).toBeInTheDocument();
  await act(async () => { pending.resolve(); await pending.promise; });
  expect(mocks.handleLogin).toHaveBeenCalledTimes(1); noContinuation();
});
it('adds no stale continuation when submission resolves after unmount', async () => {
  const pending = deferred(); mocks.handleLogin.mockImplementation((event: FormEvent) => { event.preventDefault(); return pending.promise; });
  const view = render(<Login />, { wrapper }); fireEvent.submit(screen.getByRole('form')); view.unmount();
  await act(async () => { pending.resolve(); await pending.promise; });
  expect(mocks.handleLogin).toHaveBeenCalledTimes(1); noContinuation();
});
it('keeps the independent back action working', () => {
  render(<Login />, { wrapper }); fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(mocks.navigate).toHaveBeenCalledWith('/welcome'); expect(mocks.handleLogin).not.toHaveBeenCalled();
});
it('ends the half-finished sign-in when going back from the code screen', () => {
  mocks.challenge = true; render(<Login />, { wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(mocks.cancel).toHaveBeenCalledOnce(); noContinuation();
});
