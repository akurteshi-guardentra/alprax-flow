import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), invoke: vi.fn(), onAuthStateChange: vi.fn(), importKey: vi.fn(), deriveKey: vi.fn(), encrypt: vi.fn(), decrypt: vi.fn(), random: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: m.getSession, getUser: m.getUser, onAuthStateChange: m.onAuthStateChange }, functions: { invoke: m.invoke } } }));
import { encryptStellarSecret, decryptStellarSecret, migrateLegacySecret } from '@/lib/security/encryption';
const syntheticSecret = 'S' + 'x'.repeat(55); // Deliberately not a real Stellar key.
const ciphertext = btoa(String.fromCharCode(...new Uint8Array(46).fill(7)));
const serverKey = (owner: string) => btoa(owner.repeat(32));
type Session = { access_token: string; refresh_token: string; user: { id: string } };
let current: Session | null;
let listeners: Set<(event: string, session: Session | null) => void>;
let unsubscribers: Array<ReturnType<typeof vi.fn>>;
const session = (owner: string): Session => ({ access_token: `${owner}-token`, refresh_token: `${owner}-refresh`, user: { id: owner } });
function switchOwner(owner: string | null) { current = owner ? session(owner) : null; listeners.forEach(listener => listener(owner ? 'SIGNED_IN' : 'SIGNED_OUT', current)); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function untilCalled(mock: ReturnType<typeof vi.fn>) { for (let i = 0; i < 50 && !mock.mock.calls.length; i++) await Promise.resolve(); expect(mock).toHaveBeenCalled(); }
beforeEach(() => {
  vi.resetAllMocks(); current = session('A'); listeners = new Set(); unsubscribers = [];
  m.onAuthStateChange.mockImplementation((callback: (event: string, value: Session | null) => void) => {
    listeners.add(callback); const unsubscribe = vi.fn(() => listeners.delete(callback)); unsubscribers.push(unsubscribe);
    return { data: { subscription: { unsubscribe } } };
  });
  m.getSession.mockImplementation(async () => ({ data: { session: current }, error: null }));
  m.getUser.mockImplementation(async (token: string) => ({ data: { user: { id: token[0], email: `${token[0]}@example.invalid`, created_at: 'synthetic-date' } }, error: null }));
  m.invoke.mockImplementation(async (_name: string, options: { headers: { Authorization: string } }) => ({ data: { key: serverKey(options.headers.Authorization.includes('A-token') ? 'A' : 'B') }, error: null }));
  m.importKey.mockResolvedValue({ type: 'mock-import' }); m.deriveKey.mockResolvedValue({ type: 'mock-derived' });
  m.encrypt.mockResolvedValue(new Uint8Array([3, 4]).buffer);
  m.decrypt.mockResolvedValue(new TextEncoder().encode(syntheticSecret).buffer);
  m.random.mockImplementation((bytes: Uint8Array) => bytes.fill(bytes.length === 32 ? 1 : 2));
  vi.stubGlobal('crypto', { getRandomValues: m.random, subtle: { importKey: m.importKey, deriveKey: m.deriveKey, encrypt: m.encrypt, decrypt: m.decrypt } });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('fetches separate captured-owner material for A and B without a global cache', async () => {
  await encryptStellarSecret(syntheticSecret); switchOwner('B'); await encryptStellarSecret(syntheticSecret);
  expect(m.invoke).toHaveBeenCalledTimes(2);
  expect(m.invoke.mock.calls.map(call => call[1].headers.Authorization)).toEqual(['Bearer A-token', 'Bearer B-token']);
  expect(m.getUser.mock.calls.map(call => call[0])).toEqual(['A-token', 'B-token']);
  expect(m.importKey.mock.calls.map(call => new TextDecoder().decode(call[1]))).toEqual([`${serverKey('A')}:A`, `${serverKey('B')}:B`]);
  expect(listeners.size).toBe(0);
});

it('preserves ciphertext framing and derivation parameters with fully stubbed crypto', async () => {
  const result = await encryptStellarSecret(syntheticSecret, 'A');
  expect([...atob(result)].map(character => character.charCodeAt(0))).toEqual([...Array(32).fill(1), ...Array(12).fill(2), 3, 4]);
  expect(m.importKey.mock.calls[0][2]).toBe('PBKDF2');
  expect(m.deriveKey.mock.calls[0][0]).toMatchObject({ name: 'PBKDF2', iterations: 600000, hash: 'SHA-256' });
  expect(m.deriveKey.mock.calls[0][2]).toEqual({ name: 'AES-GCM', length: 256 });
  expect(m.encrypt.mock.calls[0][0]).toMatchObject({ name: 'AES-GCM' });
  expect(m.deriveKey.mock.calls[0][4]).toEqual(['encrypt', 'decrypt']);
});

it.each(['missing', 'auth error', 'wrong owner', 'expected owner'])('rejects %s before key fetch or crypto', async mode => {
  if (mode === 'missing') current = null;
  if (mode === 'auth error') m.getUser.mockResolvedValue({ data: { user: null }, error: new Error('sensitive backend error') });
  if (mode === 'wrong owner') m.getUser.mockResolvedValue({ data: { user: { id: 'B' } }, error: null });
  await expect(encryptStellarSecret(syntheticSecret, mode === 'expected owner' ? 'B' : undefined)).rejects.toThrow('Encryption failed');
  expect(m.invoke).not.toHaveBeenCalled(); expect(m.random).not.toHaveBeenCalled(); expect(m.importKey).not.toHaveBeenCalled(); expect(listeners.size).toBe(0);
});

it.each([null, 42, '', 'malformed', btoa('too-short')])('rejects malformed server key %# without crypto', async key => {
  m.invoke.mockResolvedValue({ data: { key }, error: null });
  await expect(encryptStellarSecret(syntheticSecret)).rejects.toThrow('Encryption failed');
  expect(m.importKey).not.toHaveBeenCalled(); expect(listeners.size).toBe(0);
});

it.each(['invoke', 'importKey', 'deriveKey', 'encrypt'])('rejects an owner switch during %s without publishing an old result', async stage => {
  const pending = deferred<unknown>(); m[stage].mockReturnValueOnce(pending.promise);
  const operation = encryptStellarSecret(syntheticSecret);
  const rejection = expect(operation).rejects.toThrow('Encryption failed');
  await untilCalled(m[stage]); switchOwner('B');
  pending.resolve(stage === 'invoke' ? { data: { key: serverKey('A') }, error: null } : stage === 'encrypt' ? new Uint8Array([3, 4]).buffer : { type: 'mock-key' });
  await rejection; expect(listeners.size).toBe(0);
});

it('rejects A -> B -> A while the key fetch is pending and does not cache its result', async () => {
  const pending = deferred<unknown>(); m.invoke.mockReturnValueOnce(pending.promise);
  const operation = encryptStellarSecret(syntheticSecret); const rejected = expect(operation).rejects.toThrow('Encryption failed');
  await untilCalled(m.invoke); switchOwner('B'); switchOwner('A');
  pending.resolve({ data: { key: serverKey('A') }, error: null }); await rejected;
  await encryptStellarSecret(syntheticSecret); expect(m.invoke).toHaveBeenCalledTimes(2);
});

it('rejects changed session even without an auth event', async () => {
  const pending = deferred<unknown>(); m.invoke.mockReturnValueOnce(pending.promise);
  const operation = encryptStellarSecret(syntheticSecret); const rejected = expect(operation).rejects.toThrow('Encryption failed');
  await untilCalled(m.invoke); current = session('B');
  pending.resolve({ data: { key: serverKey('A') }, error: null }); await rejected;
});

it('decrypts with the captured owner and retains the same legacy metadata fallback', async () => {
  m.decrypt.mockRejectedValueOnce(new Error('mock authentication tag failure'));
  expect(await decryptStellarSecret(ciphertext, 'A')).toBe(syntheticSecret);
  expect(m.getUser).toHaveBeenCalledTimes(1);
  expect(m.importKey.mock.calls.map(call => new TextDecoder().decode(call[1]))).toEqual([`${serverKey('A')}:A`, 'A_A@example.invalid_synthetic-date']);
  expect(listeners.size).toBe(0);
});

it('permits historical fallback on key-service failure only within the same session', async () => {
  m.invoke.mockResolvedValue({ data: null, error: new Error('unavailable') });
  expect(await decryptStellarSecret(ciphertext)).toBe(syntheticSecret);
  expect(new TextDecoder().decode(m.importKey.mock.calls[0][1])).toBe('A_A@example.invalid_synthetic-date');
});

it('never returns late plaintext or falls back under a replacement account', async () => {
  const pending = deferred<ArrayBuffer>(); m.decrypt.mockReturnValueOnce(pending.promise);
  const operation = decryptStellarSecret(ciphertext); const rejected = expect(operation).rejects.toThrow('Decryption failed');
  await untilCalled(m.decrypt); switchOwner('B');
  pending.resolve(new TextEncoder().encode(syntheticSecret).buffer); await rejected;
  expect(m.deriveKey).toHaveBeenCalledTimes(1); expect(m.getUser).toHaveBeenCalledTimes(1); expect(listeners.size).toBe(0);
});

it('passes an explicit owner through the legacy conversion utility without writing stored rows', async () => {
  await expect(migrateLegacySecret(btoa(syntheticSecret), 'B')).rejects.toThrow('Migration failed');
  expect(m.invoke).not.toHaveBeenCalled(); expect(m.encrypt).not.toHaveBeenCalled();
});

it('does not log raw transport or cryptographic errors', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {}); const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  m.invoke.mockRejectedValue(new Error('synthetic private transport details'));
  await expect(encryptStellarSecret(syntheticSecret)).rejects.toThrow('Encryption failed');
  expect(error).not.toHaveBeenCalled(); expect(warning).not.toHaveBeenCalled(); error.mockRestore(); warning.mockRestore();
});
