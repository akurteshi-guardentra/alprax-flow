// Each wallet has a random key of its own. The server keeps it only in locked form,
// together with the number of the server key that locked it, so that key can be replaced.
const encoder = new TextEncoder();
export const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const toBytes = (text: string) => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));

export async function seal(key: CryptoKey, plain: Uint8Array, about: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(about) }, key, plain as BufferSource));
  return toText(new Uint8Array([...iv, ...sealed]));
}
export async function unseal(key: CryptoKey, text: string, about: string): Promise<Uint8Array> {
  const bytes = toBytes(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(about) }, key, bytes.slice(12)));
}
export const importKey = (bytes: Uint8Array) => crypto.subtle.importKey('raw', bytes as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);

export const LOCK_VERSION = 1;
/** Server only. `secrets` holds the server key of every version still in use. */
export function createLocks(secrets: Record<number, string>) {
  async function serverKey(version: number): Promise<CryptoKey> {
    const secret = secrets[version];
    if (!secret || secret.length < 40) throw new Error('Server key unavailable');
    const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('alprax-real-money-test'), info: encoder.encode(`v${version}`) },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  return {
    make: async (owner: string) => seal(await serverKey(LOCK_VERSION), crypto.getRandomValues(new Uint8Array(32)), owner),
    open: async (locked: string, version: number, owner: string) => unseal(await serverKey(version), locked, owner),
  };
}
