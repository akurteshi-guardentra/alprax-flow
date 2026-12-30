/**
 * Lock keys and the wallet keys they protect. Lock key 1 comes from
 * WALLET_MASTER_KEY, later ones from WALLET_LOCK_KEY_2, WALLET_LOCK_KEY_3 and so on.
 * The newest locks new wallet keys. See docs/HOSTING.md, "Wallet keys".
 */
export type LockKeys = { newest: number; keys: Map<number, CryptoKey>; marks: Record<string, string> };

const text = new TextEncoder();
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));

async function derive(secret: string, salt: string, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: text.encode(salt), info: text.encode(info) }, base, 256));
}

/** The key that wallets from before 30 December 2026 were locked with. Never change this: they would not open again. */
export const calculatedWalletKey = (master: string, owner: string) => derive(master, 'alprax-wallet-hkdf-v1', `alprax:wallet:${owner}`);

export const newWalletKey = () => crypto.getRandomValues(new Uint8Array(32));

export async function readLockKeys(env: (name: string) => string | undefined): Promise<LockKeys | null> {
  const lock: LockKeys = { newest: 0, keys: new Map(), marks: {} };
  for (let version = 1; version <= 20; version++) {
    const secret = env(version === 1 ? 'WALLET_MASTER_KEY' : `WALLET_LOCK_KEY_${version}`);
    if (!secret) continue;
    if (version > 1 && secret.length < 32) throw new Error(`WALLET_LOCK_KEY_${version} is too short`);
    const key = await derive(secret, 'alprax-wallet-lock-v1', 'key');
    lock.keys.set(version, await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']));
    lock.marks[version] = [...await derive(secret, 'alprax-wallet-lock-v1', 'mark')].map(byte => byte.toString(16).padStart(2, '0')).join('');
    lock.newest = version;
  }
  return lock.newest ? lock : null;
}

// Binds a locked key to its person and lock, so that swapped rows don't open.
const label = (owner: string, version: number) => text.encode(`alprax:wallet-key:${version}:${owner}`);

export async function lockWalletKey(locks: LockKeys, owner: string, key: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(owner, locks.newest) }, locks.keys.get(locks.newest)!, key);
  return base64(new Uint8Array([...iv, ...new Uint8Array(locked)]));
}

export async function unlockWalletKey(locks: LockKeys, owner: string, version: number, locked: string): Promise<Uint8Array<ArrayBuffer>> {
  const key = locks.keys.get(version);
  if (!key) throw new Error(`Lock key ${version} is missing`);
  const bytes = fromBase64(locked);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: label(owner, version) }, key, bytes.slice(12)));
}
