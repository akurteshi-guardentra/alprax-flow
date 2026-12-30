import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { secondStepMissing } from '../_shared/second-step.ts';
import { calculatedWalletKey, lockWalletKey, newWalletKey, readLockKeys, unlockWalletKey } from '../_shared/wallet-keys.ts';

/**
 * Gives a signed-in person the key that opens their own wallet. The key is random
 * and stored only in locked form; the lock keys never leave this function.
 * Wallets from before that keep the key they had, now stored the same way.
 */
type Stored = { version: number; locked: string };

const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authorization = req.headers.get('Authorization');
    if (!authorization) return reply(401, { error: 'Missing authorization' });
    const locks = await readLockKeys(name => Deno.env.get(name));
    if (!locks) return reply(500, { error: 'Server not configured' });

    const token = authorization.replace(/^Bearer /i, '');
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return reply(401, { error: 'Unauthorized' });
    if (secondStepMissing(token, caller.user)) return reply(403, { error: 'Finish signing in with your code first' });

    const ask = async (name: string, values: object) => {
      const { data, error } = await admin.rpc(name, values);
      if (error) throw new Error(`${name}: ${error.message}`);
      return data;
    };
    const keep = async (owner: string, was: string | null, key: Uint8Array<ArrayBuffer>): Promise<Stored> => {
      const stored = await ask('wallet_key_keep', {
        p_owner: owner, p_was: was, p_version: locks.newest, p_locked: await lockWalletKey(locks, owner, key),
      });
      if (!stored) throw new Error('A wallet key was not kept');
      return stored;
    };
    const calculated = (owner: string) => {
      const master = Deno.env.get('WALLET_MASTER_KEY');
      if (!master) throw new Error('WALLET_MASTER_KEY is still needed');
      return calculatedWalletKey(master, owner);
    };

    const owner = caller.user.id;
    const found = await ask('wallet_key_open', { p_owner: owner, p_marks: locks.marks });
    if (found.stopped) return reply(503, { error: 'Wallets are paused' });
    let stored: Stored = found;
    if (!found.locked) stored = await keep(owner, null, found.has_wallet ? await calculated(owner) : newWalletKey());
    const key = await unlockWalletKey(locks, owner, stored.version, stored.locked);
    if (stored.version < locks.newest) await keep(owner, stored.locked, key);

    // Every request also moves a few keys of people who don't come by themselves.
    const moveOthers = async () => {
      const waiting = await ask('wallet_keys_waiting', { p_version: locks.newest, p_limit: 20 });
      for (const row of waiting) {
        await keep(row.owner, row.locked, row.locked
          ? await unlockWalletKey(locks, row.owner, row.version, row.locked) : await calculated(row.owner));
      }
    };
    const moving = moveOthers().catch(error => console.error('wallet-encryption-key, moving keys:', error instanceof Error ? error.message : 'unknown'));
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil(work: Promise<unknown>): void } }).EdgeRuntime;
    if (runtime) runtime.waitUntil(moving); else await moving;

    return reply(200, { key: btoa(String.fromCharCode(...key)) });
  } catch (error) {
    console.error('wallet-encryption-key failed:', error instanceof Error ? error.message : 'unknown');
    return reply(500, { error: 'Internal error' });
  }
});
