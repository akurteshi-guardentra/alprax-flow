import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBiometricAuth } from '@/hooks/use-biometric-auth';
const probe = vi.fn();
const credentials = { create: vi.fn(), get: vi.fn(), store: vi.fn(), preventSilentAccess: vi.fn() };
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials');
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
async function flush() { await act(async () => { await Promise.resolve(); }); }
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: probe });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: credentials });
  probe.mockResolvedValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  for (const operation of Object.values(credentials)) expect(operation).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  if (originalCredentials) Object.defineProperty(navigator, 'credentials', originalCredentials);
  else Reflect.deleteProperty(navigator, 'credentials');
});

it('reports browser capability without claiming registered credentials', async () => {
  const { result } = renderHook(useBiometricAuth);
  expect(result.current.loading).toBe(true);
  await flush();
  expect(result.current).toMatchObject({ isSupported: true, isBiometricAvailable: true, isRegistered: false, loading: false, error: null });
});

it.each([false, null, undefined, 'true'])('fails closed for unsupported or malformed capability %s', async value => {
  probe.mockResolvedValue(value);
  const { result } = renderHook(useBiometricAuth); await flush();
  expect(result.current).toMatchObject({ isSupported: false, isBiometricAvailable: false, isRegistered: false, loading: false });
  expect(result.current.error).toBe('Biometric authentication is not supported on this device');
});

it.each([undefined, {}])('safely handles missing credential capability API %s', async api => {
  vi.stubGlobal('PublicKeyCredential', api);
  const { result } = renderHook(useBiometricAuth); await flush();
  expect(result.current.isSupported).toBe(false); expect(result.current.loading).toBe(false);
  expect(probe).not.toHaveBeenCalled();
});

it.each(['throw', 'reject'])('sanitizes a null capability %s', async mode => {
  if (mode === 'throw') probe.mockImplementation(() => { throw null; });
  else probe.mockRejectedValue(null);
  const { result } = renderHook(useBiometricAuth); await flush();
  expect(result.current).toMatchObject({ isSupported: false, loading: false, error: 'Unable to check biometric support' });
  expect(console.error).toHaveBeenCalledExactlyOnceWith('Unable to check biometric support');
});

it.each(['resolve', 'reject'])('ignores a pending probe %s after unmount', async mode => {
  const pending = deferred<boolean>(); probe.mockReturnValue(pending.promise);
  const { result, unmount } = renderHook(useBiometricAuth);
  const initial = result.current; unmount();
  await act(async () => { if (mode === 'resolve') pending.resolve(true); else pending.reject('private failure'); });
  expect(result.current).toBe(initial); expect(console.error).not.toHaveBeenCalled();
});

it('ignores a StrictMode abandoned probe even when it completes last', async () => {
  const old = deferred<boolean>(); const current = deferred<boolean>();
  probe.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const { result } = renderHook(useBiometricAuth, { wrapper: strict });
  expect(probe).toHaveBeenCalledTimes(2);
  await act(async () => current.resolve(false));
  expect(result.current.isSupported).toBe(false);
  await act(async () => old.resolve(true));
  expect(result.current.isSupported).toBe(false); expect(result.current.loading).toBe(false);
});

it('keeps all unsupported credential operations false without browser prompts or state changes', async () => {
  const { result, unmount } = renderHook(useBiometricAuth); await flush();
  const operations = [result.current.register, result.current.authenticate, result.current.deregister];
  for (const operation of operations) expect(await operation()).toMatchObject({ success: false, message: expect.stringContaining('backend setup') });
  expect(result.current.isRegistered).toBe(false);
  unmount();
  for (const operation of operations) expect((await operation()).success).toBe(false);
});
