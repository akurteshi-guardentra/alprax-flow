import { SIGNUP_COUNTRIES } from '@/lib/constants/countries';
import { supabase } from '@/integrations/supabase/client';

export interface FoundPerson {
  email: string;
  /** Only when the server chooses to share it. Never guessed from the email. */
  name: string | null;
  country: string | null;
  canReceive: boolean;
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The server limits how often one account may search. */
export class TooManySearches extends Error {}

/** Profiles hold either a country's name or its two-letter code. */
const countryName = (value: string | null) => SIGNUP_COUNTRIES.find(([code]) => code === value)?.[1] ?? value;

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/**
 * Looks one person up by the exact email they signed up with. Null means the server
 * answered that nobody uses it; any failure throws, so it can't be mistaken for that.
 */
export async function findPersonByEmail(input: string): Promise<FoundPerson | null> {
  const email = input.trim().toLowerCase();
  const { data, error } = await supabase.functions.invoke('find-user-by-email', { body: { email } });
  if (error?.context?.status === 429) throw new TooManySearches();
  const rows: unknown = data?.data;
  if (error || !Array.isArray(rows)) throw new Error('Search unavailable');
  if (rows.length === 0) return null;
  const row = rows[0] as Record<string, unknown> | null;
  if (rows.length !== 1 || text(row?.email)?.toLowerCase() !== email) throw new Error('Search unavailable');
  return { email, name: text(row?.display_name), country: countryName(text(row?.country)), canReceive: row?.has_stellar_account === true };
}
