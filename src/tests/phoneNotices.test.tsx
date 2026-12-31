import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), invoke: vi.fn(), error: vi.fn(), platform: 'web',
  push: { checkPermissions: vi.fn(), requestPermissions: vi.fn(), createChannel: vi.fn(), register: vi.fn(), unregister: vi.fn(), addListener: vi.fn() },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'A' }, loading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: mocks.rpc, functions: { invoke: mocks.invoke } } }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.platform !== 'web', getPlatform: () => mocks.platform } }));
vi.mock('@capacitor/push-notifications', () => ({ PushNotifications: mocks.push }));

const NAME = 'Also when Alprax is closed';
let known: boolean, found: { unsubscribe: ReturnType<typeof vi.fn>; toJSON: () => object } | null;
const subscribe = vi.fn(), ask = vi.fn();
const saved = () => mocks.rpc.mock.calls.filter(([name]) => name === 'set_phone_notices').map(([, args]) => args);
const make = () => ({ unsubscribe: vi.fn(async () => { found = null; return true; }), toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'KEY=', auth: 'SECRET==' } }) });
/** A fresh module each time, because it remembers the server's key. */
const open = async () => {
  vi.resetModules();
  const { default: Notifications } = await import('@/pages/Notifications');
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Notifications /></MemoryRouter></QueryClientProvider>);
  await screen.findByText('Tell me when');
};

beforeEach(() => {
  known = false; found = null; mocks.platform = 'web'; localStorage.clear();
  mocks.invoke.mockResolvedValue({ data: { key: 'SERVER' }, error: null });
  mocks.rpc.mockImplementation(async (name: string, args: { p_known_only: boolean }) => {
    if (name === 'my_notices') return { data: { unread: 0, off: [], notices: [] }, error: null };
    if (name === 'stop_phone_notices') { known = false; return { data: null, error: null }; }
    if (args.p_known_only) return { data: known, error: null };
    known = true;
    return { data: true, error: null };
  });
  subscribe.mockImplementation(async () => found = make());
  ask.mockImplementation(async () => { Object.assign(Notification, { permission: 'granted' }); return 'granted'; });
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: ask });
  vi.stubGlobal('PushManager', class {});
  const scope = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  const registration = { scope, pushManager: { getSubscription: async () => found, subscribe } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: async () => registration, getRegistration: async () => registration, ready: Promise.resolve(registration) } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

describe('in a browser', () => {
  it('is off until the person turns it on, and asks nothing before', async () => {
    await open();
    const button = await screen.findByRole('switch', { name: NAME });
    expect(button).toHaveAttribute('aria-checked', 'false');
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-checked', 'true'));
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'SERVER' });
    expect(saved()).toEqual([{ p_channel: 'web', p_address: 'https://fcm.googleapis.com/x', p_key: 'KEY', p_secret: 'SECRET', p_language: 'en', p_known_only: false }]);
    const mine = found!;
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-checked', 'false'));
    expect(mine.unsubscribe).toHaveBeenCalledOnce();
  });
  it('shows it as off when it was turned on for an earlier sign-in', async () => {
    found = make(); Object.assign(Notification, { permission: 'granted' });
    await open();
    expect(await screen.findByRole('switch', { name: NAME })).toHaveAttribute('aria-checked', 'false');
    expect(saved()[0]).toMatchObject({ p_known_only: true });
  });
  it('says so when it could not be saved, or when the person refuses', async () => {
    await open();
    const button = await screen.findByRole('switch', { name: NAME });
    subscribe.mockRejectedValueOnce(new Error('private'));
    fireEvent.click(button);
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("That couldn't be saved. Please try again."));
    expect(button).toHaveAttribute('aria-checked', 'false');
    ask.mockResolvedValue('denied');
    fireEvent.click(button);
    expect(await screen.findByText(/are blocked here/)).toBeInTheDocument();
  });
  it('is left out where the server has no key or the browser cannot do it', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: new Error('Not set up') });
    await open();
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
    expect(screen.queryByText('On this device')).toBeNull();
  });
  it('tells iPhone owners to use the Home Screen first', async () => {
    Reflect.deleteProperty(window, 'PushManager');
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    await open();
    expect(await screen.findByText(/first add Alprax to your Home Screen/)).toBeInTheDocument();
  });
  it('gives up the address when the person signs out', async () => {
    const mine = found = make();
    await (await import('@/lib/phone-notices')).forgetPhoneNotices();
    expect(mine.unsubscribe).toHaveBeenCalledOnce();
  });
});

describe('in the phone apps', () => {
  beforeEach(() => {
    mocks.platform = 'android';
    mocks.push.checkPermissions.mockResolvedValue({ receive: 'prompt' });
    mocks.push.requestPermissions.mockImplementation(async () => { mocks.push.checkPermissions.mockResolvedValue({ receive: 'granted' }); return { receive: 'granted' }; });
    const listeners: Record<string, (event: object) => void> = {};
    mocks.push.addListener.mockImplementation(async (name: string, run: (event: object) => void) => { listeners[name] = run; return { remove: async () => undefined }; });
    mocks.push.register.mockImplementation(async () => { listeners.registration({ value: 'TOKEN' }); });
    mocks.push.createChannel.mockResolvedValue(undefined); mocks.push.unregister.mockResolvedValue(undefined);
  });
  it('never touches it in an app built without Google\'s part, which would crash', async () => {
    await open();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByText('On this device')).toBeNull();
    const lib = await import('@/lib/phone-notices');
    await lib.renewPhoneNotices(); await lib.forgetPhoneNotices();
    for (const call of Object.values(mocks.push)) expect(call).not.toHaveBeenCalled();
  });
  it('keeps the phone\'s address, and asks Google for none while it is off', async () => {
    vi.stubEnv('VITE_PHONE_NOTICES', 'android');
    await open();
    const button = await screen.findByRole('switch', { name: NAME });
    expect(mocks.push.register).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-checked', 'true'));
    expect(saved()).toEqual([{ p_channel: 'android', p_address: 'TOKEN', p_key: null, p_secret: null, p_language: 'en', p_known_only: false }]);
    await (await import('@/lib/phone-notices')).forgetPhoneNotices();
    expect(mocks.push.unregister).toHaveBeenCalledOnce();
    expect(localStorage).toHaveLength(0);
  });
});
