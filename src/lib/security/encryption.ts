import { supabase } from '@/integrations/supabase/client';

const ENCRYPTION_ALGORITHM = 'AES-GCM';
const KEY_DERIVATION_ALGORITHM = 'PBKDF2';
const ITERATIONS = 600000;
const SALT_LENGTH = 32;
const IV_LENGTH = 12;
const KEY_LENGTH = 256;

type OwnerScope = Awaited<ReturnType<typeof captureOwner>>;

/** No key cache: key material and verified metadata belong only to one operation.
 * expectedOwnerId lets callers bind their own originating owner without breaking
 * existing one-argument calls. Callers still must guard their later DB/funding work.
 */
async function captureOwner(expectedOwnerId?: string) {
  let stale = false;
  let token: string | null = null;
  let refreshToken: string | null = null;
  let ownerId: string | null = null;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
    if (!token && event === 'INITIAL_SESSION') return;
    if (event === 'SIGNED_OUT' || !session || session.access_token !== token
      || session.refresh_token !== refreshToken || session.user.id !== ownerId) stale = true;
  });
  const check = async () => {
    if (stale) throw new Error('Wallet owner changed');
    const { data, error } = await supabase.auth.getSession();
    if (stale || error || !data.session || data.session.access_token !== token
      || data.session.refresh_token !== refreshToken || data.session.user.id !== ownerId) throw new Error('Wallet session changed');
  };
  try {
    const { data: initial, error } = await supabase.auth.getSession();
    if (stale || error || !initial.session?.access_token || !initial.session.refresh_token || !initial.session.user?.id) throw new Error('Wallet authentication unavailable');
    token = initial.session.access_token;
    refreshToken = initial.session.refresh_token;
    ownerId = initial.session.user.id;
    const { data, error: verificationError } = await supabase.auth.getUser(token);
    if (verificationError || !data.user || data.user.id !== ownerId
      || (expectedOwnerId !== undefined && data.user.id !== expectedOwnerId)) throw new Error('Wallet owner verification failed');
    // Snapshot metadata once so the legacy fallback cannot resolve a different user.
    const user = { id: data.user.id, email: data.user.email, created_at: data.user.created_at };
    await check();
    return { user, token, check, close: () => subscription.unsubscribe() };
  } catch {
    subscription.unsubscribe();
    throw new Error('Wallet owner verification failed');
  }
}

async function getUserEncryptionKey(scope: OwnerScope): Promise<string> {
  await scope.check();
  const { data, error } = await supabase.functions.invoke('wallet-encryption-key', {
    headers: { Authorization: `Bearer ${scope.token}` },
  });
  await scope.check();
  // Server currently returns base64 of 32 HKDF-derived bytes. Never coerce data.
  if (error || typeof data?.key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(data.key)
    || atob(data.key).length !== 32) throw new Error('Wallet encryption key unavailable');
  return `${data.key}:${scope.user.id}`;
}

async function deriveKey(password: string, salt: Uint8Array, scope: OwnerScope): Promise<CryptoKey> {
  await scope.check();
  const imported = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), KEY_DERIVATION_ALGORITHM, false, ['deriveKey']);
  await scope.check();
  const key = await crypto.subtle.deriveKey({
    name: KEY_DERIVATION_ALGORITHM, salt: salt.buffer as ArrayBuffer,
    iterations: ITERATIONS, hash: 'SHA-256',
  }, imported, { name: ENCRYPTION_ALGORITHM, length: KEY_LENGTH }, false, ['encrypt', 'decrypt']);
  await scope.check();
  return key;
}

/** Ciphertext layout remains base64(salt[32] | IV[12] | AES-GCM ciphertext). */
export async function encryptStellarSecret(secretKey: string, expectedOwnerId?: string): Promise<string> {
  let scope: OwnerScope | undefined;
  try {
    if (!secretKey.startsWith('S') || secretKey.length !== 56) throw new Error('Invalid secret format');
    scope = await captureOwner(expectedOwnerId);
    const password = await getUserEncryptionKey(scope);
    const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const key = await deriveKey(password, salt, scope);
    const encrypted = await crypto.subtle.encrypt({ name: ENCRYPTION_ALGORITHM, iv }, key, new TextEncoder().encode(secretKey));
    await scope.check();
    const combined = new Uint8Array(salt.length + iv.length + encrypted.byteLength);
    combined.set(salt); combined.set(iv, salt.length); combined.set(new Uint8Array(encrypted), salt.length + iv.length);
    return btoa(String.fromCharCode(...combined));
  } catch {
    throw new Error('Encryption failed - unable to secure secret key');
  } finally {
    scope?.close();
  }
}

export async function decryptStellarSecret(encryptedData: string, expectedOwnerId?: string): Promise<string> {
  let scope: OwnerScope | undefined;
  try {
    const combined = new Uint8Array(atob(encryptedData).split('').map(char => char.charCodeAt(0)));
    if (combined.length < SALT_LENGTH + IV_LENGTH + 1) throw new Error('Invalid encrypted data');
    scope = await captureOwner(expectedOwnerId);
    const salt = combined.slice(0, SALT_LENGTH);
    const iv = combined.slice(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
    const encrypted = combined.slice(SALT_LENGTH + IV_LENGTH);
    const operation = scope;
    const tryDecrypt = async (password: string): Promise<string | null> => {
      try {
        const key = await deriveKey(password, salt, operation);
        const plaintext = await crypto.subtle.decrypt({ name: ENCRYPTION_ALGORITHM, iv }, key, encrypted);
        await operation.check();
        const secret = new TextDecoder().decode(plaintext);
        return secret.startsWith('S') && secret.length === 56 ? secret : null;
      } catch {
        // A cryptographic/key-service failure may try the historical format, but
        // an owner/session change must terminate without fallback or plaintext.
        await operation.check();
        return null;
      }
    };
    try {
      const modern = await tryDecrypt(await getUserEncryptionKey(operation));
      if (modern) return modern;
    } catch {
      await operation.check();
    }
    await operation.check();
    const { user } = operation;
    const legacy = await tryDecrypt(`${user.id}_${user.email}_${user.created_at}`);
    if (legacy) return legacy;
    throw new Error('No matching encryption key');
  } catch {
    throw new Error('Decryption failed - invalid password or corrupted data');
  } finally {
    scope?.close();
  }
}

/** Explicit utility only: no stored records are migrated or rewritten here. */
export async function migrateLegacySecret(legacyEncryptedData: string, expectedOwnerId?: string): Promise<string> {
  try {
    const secret = atob(legacyEncryptedData);
    if (!secret.startsWith('S') || secret.length !== 56) throw new Error('Invalid legacy data');
    return await encryptStellarSecret(secret, expectedOwnerId);
  } catch {
    throw new Error('Migration failed - unable to upgrade encryption');
  }
}

export function isLegacyFormat(encryptedData: string): boolean {
  try {
    const decoded = atob(encryptedData);
    return decoded.startsWith('S') && decoded.length === 56;
  } catch { return false; }
}
export function generateSecureSalt(): Uint8Array { return crypto.getRandomValues(new Uint8Array(SALT_LENGTH)); }
export function generateSecureIV(): Uint8Array { return crypto.getRandomValues(new Uint8Array(IV_LENGTH)); }
