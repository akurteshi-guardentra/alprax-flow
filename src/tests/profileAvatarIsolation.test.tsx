import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import type { Profile } from '@/types/profile';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'A' } as { id: string } | null, loading: false },
  getUser: vi.fn(), storage: vi.fn(), upload: vi.fn(), getPublicUrl: vi.fn(), from: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn(),
  success: vi.fn(), error: vi.fn(), dataSaver: false,
}));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, storage: { from: mocks.storage }, from: mocks.from } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: PropsWithChildren) => <div>{children}</div> } }));
vi.mock('@/hooks/use-optimized-animations', () => ({ useOptimizedAnimations: () => ({ shouldAnimate: false, getTransition: () => ({}) }) }));
vi.mock('@/hooks/use-data-saver', () => ({ useDataSaverMode: () => ({ isLowEndDevice: false, isDataSaverEnabled: mocks.dataSaver }) }));
vi.mock('@/hooks/use-network-aware-loading', () => ({ useNetworkAwareLoading: () => ({ networkStatus: 'good' }) }));
import { ProfileAvatar } from '@/components/profile/ProfileAvatar';
const profile = (id = 'A', avatar_url = '/old.png'): Profile => ({ id, avatar_url, kyc_level: 'basic', onboarding_completed: true });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
const authResult = (id = 'A') => ({ data: { user: { id } }, error: null });
function setup() {
  const view = render(<ProfileAvatar profile={profile()} />);
  return { ...view, change: (value: Profile | null) => view.rerender(<ProfileAvatar profile={value} />) };
}
async function choose(file = new File(['image'], 'photo.png', { type: 'image/png' })) {
  await act(async () => { fireEvent.change(screen.getByLabelText('Upload avatar'), { target: { files: [file] } }); });
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.auth = { user: { id: 'A' }, loading: false }; mocks.dataSaver = false;
  mocks.getUser.mockResolvedValue(authResult()); mocks.storage.mockReturnValue({ upload: mocks.upload, getPublicUrl: mocks.getPublicUrl });
  mocks.upload.mockResolvedValue({ error: null }); mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: '/new.png' } });
  mocks.from.mockReturnValue({ update: mocks.update }); mocks.update.mockReturnValue({ eq: mocks.eq }); mocks.eq.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ maybeSingle: mocks.maybeSingle }); mocks.maybeSingle.mockResolvedValue({ data: { id: 'A' }, error: null });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); })); vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('avatar owner boundary', () => {
  it.each([
    { data: { user: { id: 'B' } }, error: null },
    { data: { user: { id: 'A' } }, error: { message: 'private' } },
  ])('reverifies identity before profile mutation after upload %#', async result => {
    setup(); mocks.getUser.mockResolvedValueOnce(authResult()).mockResolvedValueOnce(result); await choose();
    expect(mocks.upload).toHaveBeenCalledOnce(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  });
  it('ignores a delayed second verification after unmount', async () => {
    const view = setup(); const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockResolvedValueOnce(authResult()).mockReturnValueOnce(pending.promise); await choose(); view.unmount();
    await act(async () => pending.resolve(authResult())); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  });

  it('uses the captured owner and a MIME-derived safe extension, confirms the row before showing success', async () => {
    setup(); const file = new File(['image'], '../bad/../x.exe', { type: 'image/png' }); await choose(file);
    expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(/^avatars\/A\/\d+\.png$/), file);
    expect(mocks.eq).toHaveBeenCalledWith('id', 'A'); expect(mocks.select).toHaveBeenCalledWith('id');
    expect(screen.getByAltText('Profile').getAttribute('src')).toBe('/new.png'); expect(mocks.success).toHaveBeenCalledOnce();
  });
  it.each(['B', null])('rejects mismatched/missing verified owner %s before storage', async id => {
    setup(); mocks.getUser.mockResolvedValue({ data: { user: id ? { id } : null }, error: null }); await choose();
    expect(mocks.storage).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  });
  it('rejects returned auth errors and sanitizes failures', async () => {
    setup(); mocks.getUser.mockResolvedValue({ ...authResult(), error: new Error('secret') }); await choose();
    expect(mocks.storage).not.toHaveBeenCalled(); expect(console.error).toHaveBeenCalledWith('Avatar update failed'); expect(mocks.error).toHaveBeenCalledWith('Failed to upload avatar');
  });
  it('ignores delayed auth after A to B to A', async () => {
    const view = setup(); const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValue(pending.promise); await choose();
    mocks.auth.user = { id: 'B' }; view.change(profile('B')); mocks.auth.user = { id: 'A' }; view.change(profile());
    await act(async () => pending.resolve(authResult())); expect(mocks.storage).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('does not update a profile after a stale upload completes', async () => {
    const view = setup(); const pending = deferred<{ error: null }>(); mocks.upload.mockReturnValue(pending.promise); await choose();
    mocks.auth.user = { id: 'B' }; view.change(profile('B', '/b.png')); await act(async () => pending.resolve({ error: null }));
    expect(mocks.getPublicUrl).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(screen.getByAltText('Profile').getAttribute('src')).toBe('/b.png');
  });
  it('ignores late profile-update completion after unmount', async () => {
    const view = setup(); const pending = deferred<{ data: { id: string }; error: null }>(); mocks.maybeSingle.mockReturnValue(pending.promise); await choose(); view.unmount();
    await act(async () => pending.resolve({ data: { id: 'A' }, error: null })); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it.each([{ data: null, error: null }, { data: { id: 'B' }, error: null }, { data: null, error: { message: 'secret' } }])('does not claim success on unconfirmed profile write %#', async result => {
    setup(); mocks.maybeSingle.mockResolvedValue(result); await choose(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledOnce(); expect(screen.getByAltText('Profile').getAttribute('src')).toBe('/old.png');
  });
  it('stops on failed upload', async () => {
    setup(); mocks.upload.mockResolvedValue({ error: { message: 'secret' } }); await choose(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.getPublicUrl).not.toHaveBeenCalled();
  });
  it('rejects empty public URLs before profile mutation', async () => {
    setup(); mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: '' } }); await choose(); expect(mocks.from).not.toHaveBeenCalled();
  });
  it('clears the native file input so selecting the same file can trigger retry', async () => {
    setup(); const input = screen.getByLabelText('Upload avatar');
    Object.defineProperty(input, 'value', { value: 'C:/fakepath/photo.png', writable: true, configurable: true });
    await choose(); expect(input).toHaveValue('');
  });
  it('coalesces repeated file selections while busy and permits retry', async () => {
    setup(); const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValueOnce(pending.promise); await choose(); await choose(); expect(mocks.getUser).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(authResult())); await choose(); expect(mocks.getUser).toHaveBeenCalledTimes(4);
  });
  it('hides foreign profile data and file controls while owner unavailable', () => {
    const view = setup(); mocks.auth.user = { id: 'B' }; view.change(profile()); expect(screen.queryByAltText('Profile')).toBeNull(); expect(screen.queryByLabelText('Upload avatar')).toBeNull();
    mocks.auth.loading = true; view.change(profile()); expect(screen.getByRole('status').textContent).toBe('Loading avatar...'); expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it.each([false, true])('preserves size limit with data saver %s', async saving => {
    mocks.dataSaver = saving; setup(); const size = (saving ? 1 : 2) * 1024 * 1024 + 1; await choose(new File([new Uint8Array(size)], 'large.png', { type: 'image/png' })); expect(mocks.getUser).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledOnce();
  });
  it.each(['text/plain', 'image/png-extra', 'toString'])('rejects unsupported MIME %s', async type => {
    setup(); await choose(new File(['x'], 'file.png', { type })); expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
