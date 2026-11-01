import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
interface FormProps { email: string; setEmail: (value: string) => void; onForgotPassword: () => Promise<void>; onNumberAuth: () => void; onFingerprint: () => Promise<void> }
const mocks = vi.hoisted(() => ({ reset: vi.fn(), success: vi.fn(), error: vi.fn(), navigate: vi.fn(), setEmail: vi.fn(), number: vi.fn(), fingerprint: vi.fn(), email: 'owner-a@example.invalid', twoFactor: false, numberMode: false, loading: false, form: null as FormProps | null }));
vi.mock('@/hooks/useLogin', () => ({ useLogin: () => ({ email: mocks.email, setEmail: mocks.setEmail, showTwoFactor: mocks.twoFactor, showNumberAuth: mocks.numberMode, isLoading: mocks.loading, handleNumberAuth: mocks.number, handleFingerprint: mocks.fingerprint, setShowNumberAuth: vi.fn() }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { resetPasswordForEmail: mocks.reset } } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }));
vi.mock('@/components/layout/UnifiedLayout', () => ({ UnifiedLayout: ({ children, onBack }: { children: ReactNode; onBack: () => void }) => <div><button onClick={onBack}>Back</button>{children}</div> }));
vi.mock('@/components/auth/LoginForm', () => ({ LoginForm: (props: FormProps) => { mocks.form = props; return <button onClick={props.onForgotPassword}>Reset</button>; } }));
vi.mock('@/components/auth/TwoFactorForm', () => ({ TwoFactorForm: () => <p>Two factor</p> }));
vi.mock('@/components/auth/NumberAuthForm', () => ({ NumberAuthForm: () => <p>Number</p> }));
import Login from '@/pages/Login';
import { absoluteAppUrl } from '@/lib/app-base';
const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
function pending() { let resolve!: (result: { error: unknown }) => void; let reject!: (error: unknown) => void; const promise = new Promise<{ error: unknown }>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => {
  vi.clearAllMocks(); mocks.email = 'owner-a@example.invalid'; mocks.twoFactor = false; mocks.numberMode = false; mocks.loading = false; mocks.form = null;
  mocks.setEmail.mockImplementation((value: string) => { mocks.email = value; });
  mocks.reset.mockResolvedValue({ error: null }); mocks.fingerprint.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); expect(console.error).not.toHaveBeenCalled(); cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Login reset request lifecycle', () => {
  it('captures email and hosted callback, ignores overlapping clicks, and permits a fresh settled request', async () => {
    const request = pending(); mocks.reset.mockReturnValueOnce(request.promise); render(<Login />, { wrapper });
    fireEvent.click(screen.getByText('Reset')); fireEvent.click(screen.getByText('Reset'));
    expect(mocks.reset).toHaveBeenCalledExactlyOnceWith('owner-a@example.invalid', { redirectTo: absoluteAppUrl('/reset-password') });
    await act(async () => { request.resolve({ error: null }); await request.promise; });
    expect(mocks.success).toHaveBeenCalledOnce();
    await act(async () => { await mocks.form!.onForgotPassword(); }); expect(mocks.reset).toHaveBeenCalledTimes(2);
  });
  it.each(['unmount', 'back', 'email ABA', 'two factor', 'number', 'login loading'])('suppresses late completion after %s', async transition => {
    const request = pending(); mocks.reset.mockReturnValue(request.promise); const view = render(<Login />, { wrapper });
    const old = mocks.form!; fireEvent.click(screen.getByText('Reset'));
    if (transition === 'unmount') view.unmount();
    else if (transition === 'back') fireEvent.click(screen.getByText('Back'));
    else if (transition === 'email ABA') act(() => { old.setEmail('owner-b@example.invalid'); old.setEmail('owner-a@example.invalid'); });
    else { if (transition === 'two factor') mocks.twoFactor = true; if (transition === 'number') mocks.numberMode = true; if (transition === 'login loading') mocks.loading = true; view.rerender(<Login />); }
    await act(async () => { request.resolve({ error: null }); await request.promise; });
    await act(async () => { await old.onForgotPassword(); });
    expect(mocks.reset).toHaveBeenCalledOnce(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
    if (transition === 'back') expect(mocks.navigate).toHaveBeenCalledWith('/welcome');
  });
  it.each(['number', 'fingerprint'])('invalidates synchronously before the %s action', async action => {
    const request = pending(); mocks.reset.mockReturnValue(request.promise); render(<Login />, { wrapper });
    fireEvent.click(screen.getByText('Reset'));
    await act(async () => { if (action === 'number') mocks.form!.onNumberAuth(); else await mocks.form!.onFingerprint(); request.resolve({ error: null }); await request.promise; });
    expect(mocks.success).not.toHaveBeenCalled(); expect(action === 'number' ? mocks.number : mocks.fingerprint).toHaveBeenCalledOnce();
  });
  it.each(['rejected', 'returned'])('uses only a generic %s active-request error and permits retry', async mode => {
    if (mode === 'rejected') mocks.reset.mockRejectedValueOnce(new Error('private server details'));
    else mocks.reset.mockResolvedValueOnce({ error: { message: 'private server details' } });
    render(<Login />, { wrapper }); await act(async () => { await mocks.form!.onForgotPassword(); });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('Failed to send password reset email');
    await act(async () => { await mocks.form!.onForgotPassword(); }); expect(mocks.reset).toHaveBeenCalledTimes(2);
  });
  it('suppresses a late rejected request after email edits, then uses the new captured address', async () => {
    const request = pending(); mocks.reset.mockReturnValueOnce(request.promise); render(<Login />, { wrapper });
    const first = mocks.form!.onForgotPassword(); act(() => { mocks.form!.setEmail('owner-b@example.invalid'); });
    await act(async () => { request.reject(new Error('private')); await first; });
    expect(mocks.error).not.toHaveBeenCalled(); await act(async () => { await mocks.form!.onForgotPassword(); });
    expect(mocks.reset).toHaveBeenLastCalledWith('owner-b@example.invalid', { redirectTo: absoluteAppUrl('/reset-password') });
  });
  it('does not send empty email or start during login loading', async () => {
    mocks.email = ' '; const view = render(<Login />, { wrapper }); await act(async () => { await mocks.form!.onForgotPassword(); });
    expect(mocks.error).toHaveBeenCalledWith('Please enter your email first'); expect(mocks.reset).not.toHaveBeenCalled();
    mocks.email = 'owner-a@example.invalid'; mocks.loading = true; view.rerender(<Login />); await act(async () => { await mocks.form!.onForgotPassword(); }); expect(mocks.reset).not.toHaveBeenCalled();
  });
});
