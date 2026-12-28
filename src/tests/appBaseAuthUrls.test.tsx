import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ reset: vi.fn(), signup: vi.fn(), session: vi.fn(), oauth: vi.fn(), navigate: vi.fn(), params: new URLSearchParams(), location: { origin: 'https://fixture.invalid', pathname: '/', search: '', hash: '', href: '' } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { resetPasswordForEmail: mocks.reset, signUp: mocks.signup, getSession: mocks.session, oauth: { getAuthorizationDetails: mocks.oauth, approveAuthorization: mocks.oauth, denyAuthorization: mocks.oauth } } } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ refreshSession: vi.fn() }) }));
vi.mock('@/hooks/useLogin', () => ({ useLogin: () => ({ email: 'fixture@example.invalid', showTwoFactor: false, showNumberAuth: false }) }));
vi.mock('@/components/auth/LoginForm', () => ({ LoginForm: ({ onForgotPassword }: {onForgotPassword: () => void}) => <button onClick={onForgotPassword}>Reset from login</button> }));
vi.mock('@/components/auth/TwoFactorForm', () => ({ TwoFactorForm: () => null }));
vi.mock('@/components/auth/NumberAuthForm', () => ({ NumberAuthForm: () => null }));
vi.mock('@/components/layout/UnifiedLayout', () => ({ UnifiedLayout: ({ children }: {children: React.ReactNode}) => <div>{children}</div> }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: {children: React.ReactNode}) => <div>{children}</div> }, AnimatePresence: ({ children }: {children: React.ReactNode}) => <>{children}</> }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate, useSearchParams: () => [mocks.params] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import Login from '@/pages/Login';
import Signup from '@/pages/Signup';
import OAuthConsent from '@/pages/OAuthConsent';
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';
import { getNextParam } from '@/lib/next-redirect';
beforeEach(() => {
  vi.clearAllMocks(); mocks.reset.mockResolvedValue({ error: null }); mocks.signup.mockResolvedValue({ data: { user: { id: 'fixture' }, session: null }, error: null }); mocks.session.mockResolvedValue({ data: { session: null }, error: null });
  mocks.params = new URLSearchParams('authorization_id=fixture'); mocks.location = { origin: 'https://fixture.invalid', pathname: '/', search: '', hash: '', href: '' };
  const original = window; vi.stubGlobal('window', new Proxy(original, { get(target, key) { return key === 'location' ? mocks.location : Reflect.get(target, key, target); } }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe.each(['/', '/alprax-flow/'])('auth callback hosting %s', base => {
  beforeEach(() => vi.stubEnv('BASE_URL', base));
  it('Login reset callback uses the hosting base', async () => {
    render(<Login />); fireEvent.click(screen.getByRole('button', { name: 'Reset from login' }));
    await waitFor(() => expect(mocks.reset).toHaveBeenCalledWith('fixture@example.invalid', { redirectTo: `https://fixture.invalid${base}reset-password` }));
  });
  it('Forgot form reset callback uses the same hosting boundary', async () => {
    render(<ForgotPasswordForm onBackToLogin={vi.fn()} />); fireEvent.change(screen.getByPlaceholderText('Enter your email'), { target: { value: 'fixture@example.invalid' } }); fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    await waitFor(() => expect(mocks.reset).toHaveBeenCalledWith('fixture@example.invalid', { redirectTo: `https://fixture.invalid${base}reset-password` }));
  });
  it('Signup preserves app-local canonical consent next in its email callback', async () => {
    const next = '/oauth/consent?authorization_id=fixture'; mocks.location.search = '?next=' + encodeURIComponent(next);
    render(<Signup />);
    for (const step of [{ Country: 'DE' }, { 'First name': 'Test', 'Last name': 'User' }, { Email: 'fixture@example.invalid' }, { Password: 'synthetic-password' }]) {
      const next = screen.queryByRole('button', { name: 'Continue' });
      for (const [label, value] of Object.entries(step)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
      if (next) fireEvent.click(next);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(mocks.signup).toHaveBeenCalled());
    expect(mocks.signup.mock.calls[0][0].options.emailRedirectTo).toBe(`https://fixture.invalid${base}oauth/consent?authorization_id=fixture`);
    fireEvent.click(await screen.findByRole('button', { name: 'Back to sign in' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/login?next=' + encodeURIComponent(next));
  });
  it('unauthenticated consent redirects to hosted login with app-local next and no fragment transport', async () => {
    mocks.location.pathname = `${base}oauth/consent`; mocks.location.search = '?authorization_id=fixture'; mocks.location.hash = '#private-fixture-fragment';
    render(<OAuthConsent />); await waitFor(() => expect(mocks.location.href).not.toBe(''));
    const login = new URL(mocks.location.href, mocks.location.origin);
    expect(login.pathname).toBe(`${base}login`); expect(getNextParam(login.search)).toBe('/oauth/consent?authorization_id=fixture');
    expect(mocks.location.href).not.toContain('private-fixture-fragment'); expect(mocks.oauth).not.toHaveBeenCalled();
  });
});
