import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile as ProfileType } from '@/types/profile';
const mocks = vi.hoisted(() => ({ owner: 'A' as string | null, loading: false, getUser: vi.fn(), from: vi.fn(), eq: vi.fn(), read: vi.fn(), insert: vi.fn(() => { throw new Error('Creation forbidden'); }), navigate: vi.fn(), error: vi.fn(), save: undefined as undefined | ((profile: ProfileType) => void) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: mocks.loading }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }));
vi.mock('@/components/profile/ProfileForm', () => ({ ProfileForm: ({ profile, setProfile }: { profile: ProfileType; setProfile: (profile: ProfileType) => void }) => { mocks.save = setProfile; return <div><p>Profile owner {profile.id}</p><p>Profile name {profile.full_name}</p></div>; } }));
vi.mock('@/components/profile/ProfileCompletionCard', () => ({ ProfileCompletionCard: () => null }));
vi.mock('@/components/profile/ProfileSecurity', () => ({ ProfileSecurity: () => null }));
vi.mock('@/components/profile/ProfileTransactions', () => ({ ProfileTransactions: () => null }));
import Profile from '@/pages/Profile';
const row = (id: string): ProfileType => ({ id, full_name: id, kyc_level: 'basic', onboarding_completed: false });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function flush() { await act(async () => { await Promise.resolve(); }); }
beforeEach(() => {
  vi.clearAllMocks(); mocks.owner = 'A'; mocks.loading = false; mocks.save = undefined;
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.owner ? { id: mocks.owner } : null }, error: null }));
  mocks.read.mockImplementation(async () => ({ data: row(mocks.owner!), error: null }));
  mocks.eq.mockReturnValue({ maybeSingle: mocks.read }); mocks.from.mockReturnValue({ select: () => ({ eq: mocks.eq }), insert: mocks.insert });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.navigate).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
it('loads only the verified owner and tolerates StrictMode', async () => {
  render(<StrictMode><Profile /></StrictMode>); await screen.findByText('Profile owner A');
  expect(mocks.eq).toHaveBeenCalledWith('id', 'A'); expect(mocks.from.mock.calls.every(([table]) => table === 'profiles')).toBe(true);
});
it('shows the name given at sign-up only while the profile has none', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'A', user_metadata: { first_name: 'Mira', last_name: 'Hoxha', country: 'AT' } } }, error: null });
  mocks.read.mockResolvedValueOnce({ data: { ...row('A'), full_name: null }, error: null });
  render(<Profile />); await screen.findByText('Profile name Mira Hoxha'); cleanup();
  render(<Profile />); await screen.findByText('Profile name A');
});
it('hides old profile immediately during auth loading, logout and account replacement', async () => {
  const view = render(<Profile />); await screen.findByText('Profile owner A'); const saved = mocks.save!;
  mocks.loading = true; view.rerender(<Profile />); expect(screen.queryByText('Profile owner A')).toBeNull();
  mocks.loading = false; mocks.owner = null; view.rerender(<Profile />); expect(screen.getByRole('status')).toHaveTextContent('Sign in');
  mocks.owner = 'B'; view.rerender(<Profile />); await screen.findByText('Profile owner B');
  act(() => saved(row('A'))); expect(screen.queryByText('Profile owner A')).toBeNull();
});
it('does not query after stale authentication completes', async () => {
  const pending = deferred<{ data: { user: { id: string } }; error: null }>(); mocks.getUser.mockReturnValueOnce(pending.promise);
  const view = render(<Profile />); mocks.owner = null; view.rerender(<Profile />);
  await act(async () => pending.resolve({ data: { user: { id: 'A' } }, error: null }));
  expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
});
it.each(['switch', 'unmount', 'ABA'])('ignores late profile read after %s', async mode => {
  const pending = deferred<{ data: ProfileType; error: null }>(); mocks.read.mockReturnValueOnce(pending.promise);
  const view = render(<Profile />); await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
  if (mode === 'unmount') view.unmount(); else { mocks.owner = 'B'; view.rerender(<Profile />); await screen.findByText('Profile owner B'); if (mode === 'ABA') { mocks.owner = 'A'; view.rerender(<Profile />); await screen.findByText('Profile owner A'); } }
  const before = mocks.getUser.mock.calls.length;
  await act(async () => pending.resolve({ data: { ...row('A'), full_name: 'old' }, error: null }));
  expect(mocks.getUser).toHaveBeenCalledTimes(before); expect(mocks.error).not.toHaveBeenCalled(); expect(screen.queryByText('Profile name old')).toBeNull();
  if (mode === 'switch') expect(screen.queryByText('Profile owner A')).toBeNull();
});
it('rejects mismatched verified identity before querying', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'B' } }, error: null }); render(<Profile />);
  await screen.findByText('Failed to load profile.'); expect(mocks.from).not.toHaveBeenCalled();
});
it('rejects a foreign returned row and accepts explicit retry', async () => {
  mocks.read.mockResolvedValueOnce({ data: row('B'), error: null }); render(<Profile />);
  await screen.findByText('Failed to load profile.'); expect(screen.queryByText('Profile owner B')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' })); await screen.findByText('Profile owner A');
});
it('shows clean missing profile without background creation or failure toast', async () => {
  mocks.read.mockResolvedValue({ data: null, error: null }); render(<Profile />);
  await screen.findByText('Your profile is not available.'); expect(mocks.error).not.toHaveBeenCalled();
});
it('rejects owner changes during final verification', async () => {
  const pending = deferred<{ data: { user: { id: string } }; error: null }>();
  mocks.getUser.mockResolvedValueOnce({ data: { user: { id: 'A' } }, error: null }).mockReturnValueOnce(pending.promise);
  render(<Profile />); await waitFor(() => expect(mocks.getUser).toHaveBeenCalledTimes(2));
  await act(async () => pending.resolve({ data: { user: { id: 'B' } }, error: null }));
  expect(screen.getByRole('status')).toHaveTextContent('Failed to load profile'); expect(screen.queryByText('Profile owner A')).toBeNull();
});
it('blocks retained foreign-owner save payloads', async () => {
  render(<Profile />); await screen.findByText('Profile owner A'); act(() => mocks.save!(row('B'))); await flush();
  expect(screen.getByText('Profile owner A')).toBeInTheDocument();
});
it('does not toast a failed read after leaving the owner', async () => {
  const pending = deferred<{ data: null; error: Error }>(); mocks.read.mockReturnValueOnce(pending.promise);
  const view = render(<Profile />); await waitFor(() => expect(mocks.read).toHaveBeenCalled());
  mocks.owner = null; view.rerender(<Profile />);
  await act(async () => pending.resolve({ data: null, error: new Error('Private error') }));
  expect(mocks.error).not.toHaveBeenCalled();
});
it('sanitizes active read failure without exposing provider details', async () => {
  mocks.read.mockResolvedValue({ data: row('A'), error: new Error('Private error') }); render(<Profile />);
  await screen.findByText('Failed to load profile.'); expect(mocks.error).toHaveBeenCalledExactlyOnceWith('Failed to load profile');
  expect(screen.queryByText('Profile owner A')).toBeNull(); expect(screen.queryByText('Private error')).toBeNull();
});
