export type PersonSearch = { kind: 'email' | 'phone' | 'username'; value: string };

/** Reads { query } or the older { email }. A query is an email, a phone number
 * in international form (+383 44 123 456) or a username (@drita). */
export function parsePersonSearch(body: unknown): PersonSearch | null {
  if (!body || typeof body !== 'object') return null;
  const { query, email } = body as { query?: unknown; email?: unknown };
  const text = query ?? email;
  if (typeof text !== 'string' || text.length > 255) return null;
  const value = text.trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { kind: 'email', value };
  if (query === undefined) return null;
  if (/^@[a-z0-9_.-]{2,40}$/.test(value)) return { kind: 'username', value: value.slice(1) };
  const phone = value.replace(/[\s().-]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{6,14}$/.test(phone) ? { kind: 'phone', value: phone } : null;
}
