import type { Factor, Session } from '@supabase/supabase-js';

type MaybeSession = Pick<Session, 'access_token' | 'user'> | null | undefined;

function tokenLevel(token: string | undefined): unknown {
  try {
    const part = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))).aal;
  } catch {
    return null; // An unreadable token never counts as a finished sign-in.
  }
}

function verifiedFactors(session: MaybeSession): Factor[] {
  return session?.user?.factors?.filter(factor => factor.status === 'verified') ?? [];
}

/**
 * True when the password was accepted but this account also needs a code.
 * This only decides which screen to show. The database and the edge functions
 * make the same check themselves and do not trust the browser.
 */
export function needsSecondStep(session: MaybeSession): boolean {
  return verifiedFactors(session).length > 0 && tokenLevel(session?.access_token) !== 'aal2';
}

/** The authenticator app to ask for a code, if the account has one. */
export function authenticatorFactorId(session: MaybeSession): string | null {
  return verifiedFactors(session).find(factor => factor.factor_type === 'totp')?.id ?? null;
}
