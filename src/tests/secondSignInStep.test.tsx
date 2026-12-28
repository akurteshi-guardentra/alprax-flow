import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: string, session: unknown) => void;
const mocks = vi.hoisted(() => ({
  stored: null as unknown, listener: null as Listener | null, from: vi.fn(),
  signIn: vi.fn(), verify: vi.fn(), signOut: vi.fn(), details: vi.fn(), invoke: vi.fn(), refresh: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, functions: { invoke: mocks.invoke }, auth: {
  onAuthStateChange: (listener: Listener) => { mocks.listener = listener; return { data: { subscription: { unsubscribe: vi.fn() } } }; },
  getSession: async () => ({ data: { session: mocks.stored }, error: null }),
  signInWithPassword: mocks.signIn, refreshSession: mocks.refresh, signOut: mocks.signOut,
  mfa: { challengeAndVerify: mocks.verify }, oauth: { getAuthorizationDetails: mocks.details },
} } }));
import { AuthProvider } from '@/contexts/AuthContext';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useLogin } from '@/hooks/useLogin';
import { needsSecondStep } from '@/lib/auth/second-step';

const token = (claims: object) => `h.${btoa(JSON.stringify(claims))}.s`;
const factor = (status = 'verified', factor_type = 'totp') => ({ id: 'factor-1', status, factor_type });
const session = (aal: string, factors?: object[]) => ({ access_token: token({ aal }), user: { id: 'owner', factors } }) as never;

function LoginScreen() {
  const login = useLogin();
  if (login.showTwoFactor) return <form aria-label="Code" onSubmit={login.handleTwoFactorSubmit}>
    <input aria-label="Digits" value={login.twoFactorCode} onChange={event => login.setTwoFactorCode(event.target.value)} />
    <button type="button" onClick={login.cancelTwoFactor}>Cancel</button>
  </form>;
  return <form aria-label="Password" onSubmit={login.handleLogin} />;
}
function mount(path: string) {
  window.history.replaceState(null, '', path);
  return render(<MemoryRouter initialEntries={[path]}><AuthProvider><Routes>
    <Route path="/login" element={<AuthGuard requireAuth={false}><LoginScreen /></AuthGuard>} />
    <Route path="/dashboard" element={<AuthGuard><p>Private page</p></AuthGuard>} />
  </Routes></AuthProvider></MemoryRouter>);
}
/** Like the real client: the new session is announced before the call returns. */
const announce = (event: string, next: unknown, result: object) => async () => {
  mocks.stored = next; act(() => mocks.listener!(event, next)); return result;
};
beforeEach(() => { vi.clearAllMocks(); mocks.stored = null; });
afterEach(cleanup);

describe('accounts with an authenticator app', () => {
  it('stay on the code screen after the password, and get in after the code', async () => {
    const half = session('aal1', [factor()]);
    mocks.signIn.mockImplementation(announce('SIGNED_IN', half, { data: { user: { id: 'owner' }, session: half }, error: null }));
    mocks.verify.mockImplementation(announce('MFA_CHALLENGE_VERIFIED', session('aal2', [factor()]), { data: {}, error: null }));
    mount('/login');
    fireEvent.submit(await screen.findByRole('form', { name: 'Password' }));
    const form = await screen.findByRole('form', { name: 'Code' });
    expect(screen.queryByText('Private page')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Digits'), { target: { value: '123456' } });
    fireEvent.submit(form);
    expect(await screen.findByText('Private page')).toBeInTheDocument();
    expect(mocks.verify).toHaveBeenCalledExactlyOnceWith({ factorId: 'factor-1', code: '123456' });
  });
  it('are sent back to the code screen when a private page is opened directly', async () => {
    mocks.stored = session('aal1', [factor()]);
    mount('/dashboard');
    expect(await screen.findByRole('form', { name: 'Code' })).toBeInTheDocument();
    expect(screen.queryByText('Private page')).not.toBeInTheDocument();
  });
  it('stay out after a wrong code', async () => {
    mocks.stored = session('aal1', [factor()]);
    mocks.verify.mockResolvedValue({ data: null, error: { code: 'mfa_verification_failed' } });
    mount('/login');
    const form = await screen.findByRole('form', { name: 'Code' });
    fireEvent.change(screen.getByLabelText('Digits'), { target: { value: '000000' } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByLabelText('Digits')).toHaveValue(''));
    expect(screen.queryByText('Private page')).not.toBeInTheDocument();
  });
  it.each(['wrong', 'too_many', null])('stay out when the recovery code is answered with %s', async result => {
    mocks.stored = session('aal1', [factor()]);
    mocks.invoke.mockResolvedValue(result ? { data: { result }, error: null } : { data: null, error: new Error('down') });
    mount('/login');
    const form = await screen.findByRole('form', { name: 'Code' });
    fireEvent.change(screen.getByLabelText('Digits'), { target: { value: '7K3M-9QXT-W2BD-5HNR-C8VA' } });
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(mocks.refresh).not.toHaveBeenCalled(); expect(mocks.verify).not.toHaveBeenCalled();
    expect(screen.queryByText('Private page')).not.toBeInTheDocument();
  });
  it('get in with the recovery code when the app is lost', async () => {
    mocks.stored = session('aal1', [factor()]);
    mocks.invoke.mockResolvedValue({ data: { result: 'right' }, error: null });
    mocks.refresh.mockImplementation(announce('TOKEN_REFRESHED', session('aal1', []), { error: null }));
    mount('/login');
    const form = await screen.findByRole('form', { name: 'Code' });
    fireEvent.change(screen.getByLabelText('Digits'), { target: { value: '7K3M-9QXT-W2BD-5HNR-C8VA' } });
    fireEvent.submit(form);
    expect(await screen.findByText('Private page')).toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('sign-in-recovery/use', { body: { code: '7K3M-9QXT-W2BD-5HNR-C8VA' } });
  });
  it('can cancel, which signs out this device only', async () => {
    mocks.stored = session('aal1', [factor()]);
    mocks.signOut.mockImplementation(announce('SIGNED_OUT', null, { error: null }));
    mount('/login');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('form', { name: 'Password' })).toBeInTheDocument();
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });
});
it('lets accounts without an app in with the password alone', async () => {
  const full = session('aal1');
  mocks.signIn.mockImplementation(announce('SIGNED_IN', full, { data: { user: { id: 'owner' }, session: full }, error: null }));
  mount('/login');
  fireEvent.submit(await screen.findByRole('form', { name: 'Password' }));
  expect(await screen.findByText('Private page')).toBeInTheDocument();
});
it('asks for the code whenever the session does not clearly prove it was entered', () => {
  for (const level of ['aal1', 'aal3', '']) expect(needsSecondStep(session(level, [factor()]))).toBe(true);
  expect(needsSecondStep({ access_token: 'unreadable', user: { factors: [factor()] } } as never)).toBe(true);
  expect(needsSecondStep(session('aal2', [factor()]))).toBe(false);
  expect(needsSecondStep(session('aal1', [factor('unverified')]))).toBe(false);
  expect(needsSecondStep(null)).toBe(false);
});
