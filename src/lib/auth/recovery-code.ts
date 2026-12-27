import type { SupabaseClient } from '@supabase/supabase-js';

type Client = Pick<SupabaseClient, 'auth' | 'functions'>;

/** Codes from an app are six digits, so anything longer is meant as a recovery code. */
export const isRecoveryCode = (typed: string) => typed.trim().length > 6;

/** Makes a new recovery code, which replaces the one before it. It can't be shown again later. */
export async function newRecoveryCode(client: Client): Promise<string> {
  const { data, error } = await client.functions.invoke('sign-in-recovery/new', { body: {} });
  if (error || typeof data?.code !== 'string') throw new Error('No recovery code');
  return data.code;
}

/** A right code takes the lost app off the account, so the password alone is enough again. */
export async function signInWithRecoveryCode(client: Client, code: string): Promise<'right' | 'wrong' | 'too_many'> {
  const { data, error } = await client.functions.invoke('sign-in-recovery/use', { body: { code } });
  const result = data?.result;
  if (error || !['right', 'wrong', 'too_many'].includes(result)) throw new Error('Recovery code not checked');
  if (result === 'right') {
    const { error: refreshError } = await client.auth.refreshSession();
    // This session still believes the app exists. A new sign-in doesn't.
    if (refreshError) await client.auth.signOut({ scope: 'local' });
  }
  return result;
}
