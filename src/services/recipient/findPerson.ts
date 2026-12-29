import { SIGNUP_COUNTRIES } from '@/lib/constants/countries';
import { supabase } from '@/integrations/supabase/client';
import { isAccountAddress } from '@/lib/stellar/address';
import { cleanUsername, isUsername } from '@/lib/username';

export interface FoundPerson {
  /** What they were found by, as it was typed: an email, or a username with its @. */
  handle: string;
  /** Only when the server chooses to share it. Never guessed from the email. */
  name: string | null;
  country: string | null;
  canReceive: boolean;
  /** Where their money goes, or null when the server didn't say. */
  address: string | null;
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The server limits how often one account may search. */
export class TooManySearches extends Error {}

/** Profiles hold either a country's name or its two-letter code. */
const countryName = (value: string | null) => SIGNUP_COUNTRIES.find(([code]) => code === value)?.[1] ?? value;

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** An email or a @username in the form the server knows, or null when it is neither. The @ may be left out. */
export function readHandle(typed: string): string | null {
  // Chat apps and websites add characters nobody can see to what people copy.
  const value = typed.replace(/\p{Cf}/gu, '').trim().toLowerCase();
  if (isEmail(value)) return value;
  const name = cleanUsername(value);
  return isUsername(name) ? `@${name}` : null;
}

/**
 * Looks one person up by their exact email or @username. Null means the server
 * answered that nobody uses it; any failure throws, so it can't be mistaken for that.
 */
export async function findPerson(handle: string): Promise<FoundPerson | null> {
  const { data, error } = await supabase.functions.invoke('find-user-by-email', { body: { query: handle } });
  if (error?.context?.status === 429) throw new TooManySearches();
  const rows: unknown = data?.data;
  if (error || !Array.isArray(rows)) throw new Error('Search unavailable');
  if (rows.length === 0) return null;
  const row = rows[0] as Record<string, unknown> | null;
  // The server repeats an email, and never tells one to someone who searched by username.
  const expected = isEmail(handle) ? handle : null;
  if (rows.length !== 1 || !row || (text(row.email)?.toLowerCase() ?? null) !== expected) throw new Error('Search unavailable');
  return { handle, name: text(row.display_name), country: countryName(text(row.country)), canReceive: row.has_stellar_account === true,
    address: isAccountAddress(row.stellar_address) ? row.stellar_address : null };
}
