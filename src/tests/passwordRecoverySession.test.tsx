import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPasswordRecovery, type RecoverySession } from '@/lib/auth/password-recovery';
const sdk = vi.hoisted(() => ({ createClient: vi.fn(), toast: vi.fn(), current: null as ReturnType<typeof createPasswordRecovery> | null }));
vi.mock('@supabase/supabase-js', () => ({ createClient: sdk.createClient }));
vi.mock('@/integrations/supabase/client', () => ({ passwordRecovery: {
  subscribe: (listener: () => void) => sdk.current!.subscribe(listener),
  getSnapshot: () => sdk.current!.getSnapshot(),
  acquire: () => sdk.current!.acquire(),
} }));
vi.mock('@/components/auth/LoginContainer', () => ({ LoginContainer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('sonner', () => ({ toast: { error: sdk.toast } }));
import { attachPasswordRecovery } from '@/integrations/supabase/password-recovery-client';
import ResetPassword from '@/pages/ResetPassword';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';

const session = (owner = 'A'): RecoverySession => ({ user: { id: owner }, access_token: `${owner}-access`, refresh_token: `${owner}-refresh`, expires_at: Date.now() / 1000 + 600 });
function source() {
  let listener: (event: string, value: RecoverySession | null) => void = () => {};
  const unsubscribe = vi.fn();
  return { auth: { onAuthStateChange(callback: typeof listener) { listener = callback; return { data: { subscription: { unsubscribe } } }; } }, emit: (event: string, value: RecoverySession | null) => listener(event, value), unsubscribe };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function setup() {
  const events = source();
  const client = { initialize: vi.fn().mockResolvedValue('A'), getOwner: vi.fn().mockResolvedValue('A'), needsCode: vi.fn().mockResolvedValue(false), verifyCode: vi.fn(), updatePassword: vi.fn().mockResolvedValue('A'), dispose: vi.fn() };
  const factory = vi.fn(() => client);
  const recovery = createPasswordRecovery(events.auth, factory);
  sdk.current = recovery;
  return { ...events, recovery, client, factory };
}
async function ready(harness: ReturnType<typeof setup>) {
  harness.emit('PASSWORD_RECOVERY', session());
  const lease = harness.recovery.acquire();
  await waitFor(() => expect(harness.recovery.getSnapshot().status).toBe('ready'));
  return lease;
}
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { cleanup(); sdk.current?.dispose(); sdk.current = null; });

it('captures recovery before page subscription and makes no auth call without a lease', async () => {
  const h = setup(); h.emit('PASSWORD_RECOVERY', session());
  await Promise.resolve(); expect(h.factory).not.toHaveBeenCalled();
  const lease = h.recovery.acquire();
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('ready'));
  expect(await lease.submit('New-password1')).toBe(true);
  expect(h.client.updatePassword).toHaveBeenCalledExactlyOnceWith('New-password1');
  expect(h.recovery.getSnapshot().status).toBe('success');
  expect(await lease.submit('Another-password2')).toBe(false);
});

it.each(['INITIAL_SESSION', 'SIGNED_IN'])('does not authorize an ordinary %s session', async event => {
  const h = setup(); h.emit(event, session()); const lease = h.recovery.acquire();
  expect(await lease.submit('New-password1')).toBe(false); expect(h.factory).not.toHaveBeenCalled();
});

it('preserves exact initial-session duplicate following a recovery event', async () => {
  const h = setup(); const value = session(); h.emit('PASSWORD_RECOVERY', value); h.emit('INITIAL_SESSION', value);
  h.recovery.acquire(); await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('ready'));
});

it.each(['missing', 'expired'])('denies %s recovery credentials', async mode => {
  const h = setup(); const value = session(); if (mode === 'expired') value.expires_at = 1; else value.refresh_token = '';
  h.emit('PASSWORD_RECOVERY', value); h.recovery.acquire(); await Promise.resolve();
  expect(h.recovery.getSnapshot().status).toBe('invalid'); expect(h.factory).not.toHaveBeenCalled();
});

it('handles a client factory exception without an unhandled promise', async () => {
  const h = setup(); h.factory.mockImplementation(() => { throw new Error('private configuration'); });
  h.emit('PASSWORD_RECOVERY', session()); h.recovery.acquire();
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('invalid'));
});

it.each(['initialize', 'getOwner'])('rejects mismatched owner during %s', async stage => {
  const h = setup(); h.client[stage].mockResolvedValue('B');
  h.emit('PASSWORD_RECOVERY', session()); h.recovery.acquire();
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('invalid'));
  expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it('invalidates pending initialization on account switch and cannot revive old A leases', async () => {
  const h = setup(); const pending = deferred<string>(); h.client.initialize.mockReturnValueOnce(pending.promise);
  h.emit('PASSWORD_RECOVERY', session()); const old = h.recovery.acquire();
  await waitFor(() => expect(h.client.initialize).toHaveBeenCalled());
  h.emit('SIGNED_IN', session('B')); h.emit('SIGNED_IN', session('A'));
  pending.resolve('A'); await Promise.resolve();
  expect(await old.submit('New-password1')).toBe(false); expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it.each(['SIGNED_OUT', 'TOKEN_REFRESHED'])('revokes recovery on %s replacement', async event => {
  const h = setup(); const lease = await ready(h);
  h.emit(event, event === 'SIGNED_OUT' ? null : { ...session(), access_token: 'changed' });
  expect(await lease.submit('New-password1')).toBe(false); expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it('stops before password update when owner switches during verification', async () => {
  const h = setup(); const lease = await ready(h); const pending = deferred<string>(); h.client.getOwner.mockReturnValueOnce(pending.promise);
  const result = lease.submit('New-password1'); h.emit('SIGNED_IN', session('B')); pending.resolve('A');
  expect(await result).toBe(false); expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it('suppresses stale success after a dispatched update and rejects duplicate submission', async () => {
  const h = setup(); const lease = await ready(h); const pending = deferred<string>(); h.client.updatePassword.mockReturnValueOnce(pending.promise);
  const first = lease.submit('New-password1'); expect(await lease.submit('Duplicate-password2')).toBe(false);
  await waitFor(() => expect(h.client.updatePassword).toHaveBeenCalledTimes(1));
  h.emit('SIGNED_IN', session('B')); pending.resolve('A');
  expect(await first).toBe(false); expect(h.recovery.getSnapshot().status).toBe('invalid');
});

it('revokes released leases synchronously but retains capability for immediate StrictMode reacquire', async () => {
  const h = setup(); const old = await ready(h); old.release(); const fresh = h.recovery.acquire();
  expect(await old.submit('New-password1')).toBe(false);
  expect(await fresh.submit('New-password1')).toBe(true);
});

it('disposes the client after final page release and suppresses retained callbacks', async () => {
  const h = setup(); const lease = await ready(h); lease.release(); await Promise.resolve();
  expect(await lease.submit('New-password1')).toBe(false); expect(h.client.dispose).toHaveBeenCalled();
  h.recovery.dispose(); expect(h.unsubscribe).toHaveBeenCalledTimes(1);
});

it('uses a separate nonpersistent client bound only to captured credentials', async () => {
  const events = source(); const value = session();
  const auth = { initialize: vi.fn().mockResolvedValue({ error: null }), stopAutoRefresh: vi.fn().mockResolvedValue(undefined),
    setSession: vi.fn().mockResolvedValue({ data: { user: { id: 'A' } }, error: null }),
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'A' } }, error: null }),
    getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'A-access', user: { id: 'A' } } }, error: null }),
    updateUser: vi.fn().mockResolvedValue({ data: { user: { id: 'A' } }, error: null }), signOut: vi.fn() };
  sdk.createClient.mockReturnValue({ auth });
  const recovery = attachPasswordRecovery(events.auth, 'https://example.invalid', 'publishable-test'); sdk.current = recovery;
  events.emit('PASSWORD_RECOVERY', value); const lease = recovery.acquire();
  await waitFor(() => expect(recovery.getSnapshot().status).toBe('ready'));
  expect(sdk.createClient).toHaveBeenCalledWith('https://example.invalid', 'publishable-test', { auth: {
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: expect.stringMatching(/^alprax-recovery-/),
  } });
  expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'A-access', refresh_token: 'A-refresh' });
  expect(await lease.submit('New-password1')).toBe(true);
  expect(auth.updateUser).toHaveBeenCalledWith({ password: 'New-password1' }); expect(auth.signOut).not.toHaveBeenCalled();
  expect(auth.stopAutoRefresh).toHaveBeenCalled();
});

it('shows no reset form for a URL flag or an ordinary session', () => {
  const h = setup(); h.emit('INITIAL_SESSION', session());
  render(<MemoryRouter initialEntries={['/reset-password#type=recovery']}><ResetPassword /></MemoryRouter>);
  expect(screen.getByText('Password reset link required')).toBeInTheDocument();
  expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument();
});

it('handles recovery captured before StrictMode page mount and shows verified success without redirect timer', async () => {
  const h = setup(); h.emit('PASSWORD_RECOVERY', session());
  render(<StrictMode><MemoryRouter initialEntries={['/reset-password']}><ResetPassword /></MemoryRouter></StrictMode>);
  await screen.findByLabelText('New Password');
  fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'New-password1' } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'New-password1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  await screen.findByText('Password updated'); expect(h.client.updatePassword).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
});

it('does not show stale form errors after unmount', async () => {
  const h = setup(); const pending = deferred<boolean>(); const submit = vi.fn(() => pending.promise);
  const view = render(<ResetPasswordForm onSubmitPassword={submit} />);
  fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'New-password1' } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'New-password1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset password' })); view.unmount();
  await act(async () => pending.resolve(false)); expect(sdk.toast).not.toHaveBeenCalled(); h.recovery.dispose();
});

it.each(['getOwner', 'updatePassword'])('invalidates an in-flight %s when its initiating lease releases even with another lease alive', async stage => {
  const h = setup(); const first = await ready(h); const pending = deferred<string>(); h.client[stage].mockReturnValueOnce(pending.promise);
  const operation = first.submit('New-password1');
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('updating'));
  if (stage === 'updatePassword') await waitFor(() => expect(h.client.updatePassword).toHaveBeenCalled());
  const second = h.recovery.acquire(); first.release(); pending.resolve('A');
  expect(await operation).toBe(false); expect(h.recovery.getSnapshot().status).toBe('invalid');
  expect(await second.submit('Another-password2')).toBe(false);
  if (stage === 'getOwner') expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it('keeps a standalone reset form disabled without a recovery capability', () => {
  render(<ResetPasswordForm />);
  expect(screen.getByRole('button', { name: 'Reset password' })).toBeDisabled();
  expect(sdk.createClient).not.toHaveBeenCalled();
});

it('asks for the authenticator code first, and lets a wrong code be tried again', async () => {
  const h = setup(); h.client.needsCode.mockResolvedValueOnce(true); h.client.verifyCode.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  h.emit('PASSWORD_RECOVERY', session());
  render(<MemoryRouter initialEntries={['/reset-password']}><ResetPassword /></MemoryRouter>);
  const enter = async (code: string) => {
    fireEvent.change(await screen.findByLabelText(/6-digit code/), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  };
  await enter('000000');
  await waitFor(() => expect(sdk.toast).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument();
  await enter('123456');
  expect(await screen.findByLabelText('New Password')).toBeInTheDocument();
  expect(h.client.verifyCode.mock.calls).toEqual([['000000'], ['123456']]);
});

it('never changes a password while the code is missing', async () => {
  const h = setup(); h.client.needsCode.mockResolvedValue(true); h.client.verifyCode.mockResolvedValue(true);
  h.emit('PASSWORD_RECOVERY', session()); const lease = h.recovery.acquire();
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('code'));
  expect(await lease.submit('New-password1')).toBe(false);
  expect(await lease.verifyCode('123456')).toBe(false); // Accepted, but the session still says otherwise.
  expect(await lease.submit('New-password1')).toBe(false);
  expect(h.client.updatePassword).not.toHaveBeenCalled();
});

it('drops a code check that finishes after the account changed', async () => {
  const h = setup(); h.client.needsCode.mockResolvedValueOnce(true); const pending = deferred<boolean>(); h.client.verifyCode.mockReturnValueOnce(pending.promise);
  h.emit('PASSWORD_RECOVERY', session()); const lease = h.recovery.acquire();
  await waitFor(() => expect(h.recovery.getSnapshot().status).toBe('code'));
  const check = lease.verifyCode('123456'); h.emit('SIGNED_IN', session('B')); pending.resolve(true);
  expect(await check).toBe(false); expect(h.recovery.getSnapshot().status).toBe('invalid');
});

it('sends the code for the authenticator app of the captured account only', async () => {
  const events = source(); const token = (aal: string) => `h.${btoa(JSON.stringify({ aal }))}.s`; let aal = 'aal1';
  const user = { id: 'A', factors: [{ id: 'factor-1', status: 'verified', factor_type: 'totp' }] };
  const answer = { data: { user }, error: null };
  const verify = vi.fn(async () => { aal = 'aal2'; return { data: {}, error: null }; });
  sdk.createClient.mockReturnValue({ auth: { initialize: vi.fn().mockResolvedValue({ error: null }), stopAutoRefresh: vi.fn().mockResolvedValue(undefined),
    setSession: vi.fn().mockResolvedValue(answer), getUser: vi.fn().mockResolvedValue(answer), updateUser: vi.fn().mockResolvedValue(answer),
    getSession: vi.fn(async () => ({ data: { session: { access_token: token(aal), user } }, error: null })), mfa: { challengeAndVerify: verify } } });
  const recovery = attachPasswordRecovery(events.auth, 'https://example.invalid', 'publishable-test'); sdk.current = recovery;
  events.emit('PASSWORD_RECOVERY', session()); const lease = recovery.acquire();
  await waitFor(() => expect(recovery.getSnapshot().status).toBe('code'));
  expect(await lease.verifyCode('123456')).toBe(true);
  expect(verify).toHaveBeenCalledExactlyOnceWith({ factorId: 'factor-1', code: '123456' });
  expect(await lease.submit('New-password1')).toBe(true);
});

it('accepts the recovery code from someone who lost the app, on the isolated client only', async () => {
  const events = source(); const token = `h.${btoa(JSON.stringify({ aal: 'aal1' }))}.s`;
  let user: object = { id: 'A', factors: [{ id: 'factor-1', status: 'verified', factor_type: 'totp' }] };
  const answer = async () => ({ data: { user }, error: null });
  const invoke = vi.fn().mockResolvedValueOnce({ data: { result: 'wrong' }, error: null }).mockResolvedValueOnce({ data: { result: 'right' }, error: null });
  sdk.createClient.mockReturnValue({ functions: { invoke }, auth: { initialize: vi.fn().mockResolvedValue({ error: null }), stopAutoRefresh: vi.fn().mockResolvedValue(undefined),
    setSession: vi.fn(answer), getUser: vi.fn(answer), updateUser: vi.fn(answer), refreshSession: vi.fn(async () => { user = { id: 'A', factors: [] }; return { error: null }; }),
    getSession: vi.fn(async () => ({ data: { session: { access_token: token, user } }, error: null })) } });
  const recovery = attachPasswordRecovery(events.auth, 'https://example.invalid', 'publishable-test'); sdk.current = recovery;
  events.emit('PASSWORD_RECOVERY', session()); const lease = recovery.acquire();
  await waitFor(() => expect(recovery.getSnapshot().status).toBe('code'));
  expect(await lease.verifyCode('7K3M-9QXT-W2BD-5HNR-C8VB')).toBe(false);
  expect(await lease.submit('New-password1')).toBe(false);
  expect(await lease.verifyCode('7K3M-9QXT-W2BD-5HNR-C8VA')).toBe(true);
  expect(await lease.submit('New-password1')).toBe(true);
});
