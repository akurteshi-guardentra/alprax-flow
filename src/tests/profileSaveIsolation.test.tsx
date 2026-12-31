import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ButtonHTMLAttributes, PropsWithChildren } from 'react';
import type { Profile } from '@/types/profile';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'A' } as { id: string } | null, loading: false },
  getUser: vi.fn(), updateUser: vi.fn(), from: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn(),
  success: vi.fn(), error: vi.fn(), handle: undefined as (() => void) | undefined,
}));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser, updateUser: mocks.updateUser }, from: mocks.from } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: PropsWithChildren) => <div>{children}</div> } }));
vi.mock('@/components/ui/button', () => ({ Button: (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
  if (props.className?.includes('transition-colors h-11')) mocks.handle = () => props.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
  return <button {...props} />;
} }));
vi.mock('@/hooks/use-mobile', () => ({ useMobile: () => ({ isMobile: false }) }));
vi.mock('@/components/profile/form-fields/FullNameField', () => ({ FullNameField: ({ profile }: { profile: Profile | null }) => <span>{profile?.full_name}</span> }));
vi.mock('@/components/profile/form-fields/PhoneNumberField', () => ({ PhoneNumberField: () => null }));
vi.mock('@/components/profile/form-fields/CountryField', () => ({ CountryField: () => null }));
vi.mock('@/components/profile/form-fields/LanguageField', () => ({ LanguageField: () => null }));
import { ProfileForm } from '@/components/profile/ProfileForm';
const profile = (id = 'A', name = 'Original'): Profile => ({ id, full_name: name, kyc_level: 'basic', onboarding_completed: true });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
const authResult = (id = 'A') => ({ data: { user: { id } }, error: null });
function setup() {
  const view = render(<ProfileForm profile={profile()} setProfile={vi.fn()} />);
  const change = (value: Profile | null) => view.rerender(<ProfileForm profile={value} setProfile={vi.fn()} />);
  change(profile('A', 'Edited'));
  return { ...view, change };
}
async function save() { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })); }); }
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); mocks.auth = { user: { id: 'A' }, loading: false };
  mocks.getUser.mockResolvedValue(authResult()); mocks.updateUser.mockResolvedValue({ data: {}, error: null }); mocks.from.mockReturnValue({ update: mocks.update });
  mocks.update.mockReturnValue({ eq: mocks.eq }); mocks.eq.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ maybeSingle: mocks.maybeSingle }); mocks.maybeSingle.mockResolvedValue({ data: { id: 'A' }, error: null });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('profile save ownership', () => {
  it('hides stale fields for a different owner and while auth loads', async () => {
    const view = setup(); expect(screen.getByText('Edited')).toBeTruthy();
    mocks.auth.user = { id: 'B' }; view.change(profile('A', 'Private A'));
    expect(screen.queryByText('Private A')).toBeNull(); expect(screen.getByRole('status').textContent).toBe('Profile unavailable for this account.');
    mocks.auth.loading = true; view.change(profile('A', 'Private A'));
    expect(screen.queryByText('Private A')).toBeNull(); expect(screen.getByRole('status').textContent).toBe('Loading profile...');
    await act(async () => vi.advanceTimersByTimeAsync(2000)); expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('updates only captured owner and reports confirmed success', async () => {
    setup(); await save(); expect(mocks.eq).toHaveBeenCalledWith('id', 'A');
    expect(mocks.update).toHaveBeenCalledWith({ full_name: 'Edited', phone_number: undefined, country: undefined, preferred_language: undefined });
    expect(mocks.select).toHaveBeenCalledWith('id'); expect(mocks.success).toHaveBeenCalledOnce();
    expect(screen.queryByText('You have unsaved changes')).toBeNull();
  });
  it.each([['+383 44 / 123-456', true], ['', true], ['12345', false], ['call me', false], ['1'.repeat(16), false]])('saves the phone number %j: %s', async (phone_number, saved) => {
    const { change } = setup(); change({ ...profile('A', 'Edited'), phone_number }); await save();
    expect(mocks.update).toHaveBeenCalledTimes(saved ? 1 : 0);
    expect(mocks.error).toHaveBeenCalledTimes(saved ? 0 : 1);
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(mocks.update).toHaveBeenCalledTimes(saved ? 1 : 0);
  });
  it('shows the new name on the other screens, only after the profile is saved', async () => {
    setup(); await save(); expect(mocks.updateUser).toHaveBeenCalledExactlyOnceWith({ data: { first_name: 'Edited', last_name: '' } });
    expect(mocks.maybeSingle.mock.invocationCallOrder[0]).toBeLessThan(mocks.updateUser.mock.invocationCallOrder[0]);
  });
  it('stays unsaved when the other screens could not be updated', async () => {
    setup(); mocks.updateUser.mockResolvedValue({ data: {}, error: { message: 'secret' } }); await save();
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledOnce(); expect(screen.getByText('You have unsaved changes')).toBeTruthy();
  });
  it.each(['B', null])('rejects changed or missing verified user %s', async id => {
    setup(); mocks.getUser.mockResolvedValue({ data: { user: id ? { id } : null }, error: null }); await save();
    expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledOnce();
  });
  it('rejects auth errors even when a matching user is returned', async () => {
    setup(); mocks.getUser.mockResolvedValue({ ...authResult(), error: new Error('secret') }); await save(); expect(mocks.from).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('Profile save failed');
  });
  it.each([{ data: null, error: null }, { data: { id: 'B' }, error: null }, { data: null, error: { message: 'secret' } }])('preserves dirty state on unconfirmed update %#', async result => {
    setup(); mocks.maybeSingle.mockResolvedValue(result); await save(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledOnce();
    expect(screen.getByText('You have unsaved changes')).toBeTruthy();
  });
  it('suppresses a delayed auth result after A to B to A', async () => {
    const view = setup(); const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValue(pending.promise); await save();
    mocks.auth.user = { id: 'B' }; view.change(profile('B')); mocks.auth.user = { id: 'A' }; view.change(profile());
    await act(async () => { pending.resolve(authResult()); }); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('suppresses an already dispatched update completion after unmount', async () => {
    const view = setup(); const pending = deferred<{ data: { id: string }; error: null }>(); mocks.maybeSingle.mockReturnValue(pending.promise); await save(); view.unmount();
    await act(async () => { pending.resolve({ data: { id: 'A' }, error: null }); }); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('makes retained save handles inert after unmount', async () => {
    const view = setup(); const retained = mocks.handle; view.unmount(); await act(async () => retained?.()); expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('does not save a profile from a different owner or while auth is loading', async () => {
    const view = setup(); view.change(profile('B', 'Edited')); await act(async () => { mocks.handle?.(); await vi.advanceTimersByTimeAsync(2000); }); expect(mocks.getUser).not.toHaveBeenCalled();
    mocks.auth.loading = true; view.change(profile('A', 'Edited')); await act(async () => { mocks.handle?.(); await vi.advanceTimersByTimeAsync(2000); }); expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('coalesces manual and auto saves while one operation is pending', async () => {
    setup(); const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValue(pending.promise);
    await act(async () => { mocks.handle?.(); mocks.handle?.(); await vi.advanceTimersByTimeAsync(2000); }); expect(mocks.getUser).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(authResult())); expect(mocks.update).toHaveBeenCalledOnce();
  });
  it('saves automatically after the delay and keeps edits made during a save dirty', async () => {
    const view = setup(); const pending = deferred<{ data: { id: string }; error: null }>(); mocks.maybeSingle.mockReturnValue(pending.promise);
    await act(async () => vi.advanceTimersByTimeAsync(2000)); expect(mocks.update).toHaveBeenCalledOnce(); view.change(profile('A', 'Newer edit'));
    await act(async () => pending.resolve({ data: { id: 'A' }, error: null })); expect(screen.getByText('You have unsaved changes')).toBeTruthy(); expect(mocks.success).toHaveBeenCalledWith('Profile saved automatically');
  });
});
