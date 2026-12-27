// No I, L, O or U, so a code can be copied from paper without mistakes.
const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 100 random bits as five groups of four, like 7K3M-9QXT-W2BD-5HNR-C8VA. */
export function newRecoveryCode(): string {
  const picked = Array.from(crypto.getRandomValues(new Uint8Array(20)), byte => letters[byte % 32]).join('');
  return picked.match(/.{4}/g)!.join('-');
}

/** The code as it was made, however it was typed. Null when it can't be one. */
export function readRecoveryCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 100) return null;
  const plain = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{20}$/.test(plain) ? plain.match(/.{4}/g)!.join('-') : null;
}

export async function hashRecoveryCode(code: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
