import { Keypair } from '@stellar/stellar-sdk';
import { supabase } from '@/integrations/supabase/client';
import { StellarAccount } from '@/lib/stellar/types';
import { server } from '@/lib/stellar/config';
import { encryptStellarSecret } from '../security/encryption';

/** Caller owns close(); the credential never adopts a replacement shared session. */
export async function captureCreationOwner(ownerId: string, isCurrent: () => boolean = () => true) {
  let stale = false;
  let token: string | null = null;
  let refreshToken: string | null = null;
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
    if (!token && event === 'INITIAL_SESSION') return;
    if (event === 'SIGNED_OUT' || !session || session.user.id !== ownerId
      || session.access_token !== token || session.refresh_token !== refreshToken) stale = true;
  });
  const current = () => !stale && isCurrent();
  const assertCurrent = () => { if (!current()) throw new Error('Wallet creation session changed'); };
  const check = async () => {
    if (!current()) throw new Error('Wallet creation session changed');
    const { data, error } = await supabase.auth.getSession();
    if (!current() || error || !data.session || data.session.user.id !== ownerId
      || data.session.access_token !== token || data.session.refresh_token !== refreshToken) {
      stale = true;
      throw new Error('Wallet creation session changed');
    }
  };
  try {
    if (!current()) throw new Error('Wallet creation unavailable');
    const { data, error } = await supabase.auth.getSession();
    if (!current() || error || !data.session?.access_token || !data.session.refresh_token
      || data.session.user.id !== ownerId) throw new Error('Wallet owner verification failed');
    token = data.session.access_token;
    refreshToken = data.session.refresh_token;
    const { data: verified, error: authError } = await supabase.auth.getUser(token);
    if (authError || verified.user?.id !== ownerId) throw new Error('Wallet owner verification failed');
    await check();
    return { token, current, check, assertCurrent, close: () => { stale = true; subscription.unsubscribe(); } };
  } catch {
    subscription.unsubscribe();
    throw new Error('Wallet owner verification failed');
  }
}

const creatingOwners = new Set<string>();

export async function createStellarAccountForUser(userId: string, isCurrent: () => boolean = () => true): Promise<StellarAccount> {
  if (creatingOwners.has(userId)) throw new Error('Wallet creation already in progress');
  creatingOwners.add(userId);
  let scope: Awaited<ReturnType<typeof captureCreationOwner>> | undefined;
  try {
    scope = await captureCreationOwner(userId, isCurrent);
    scope.assertCurrent();
    const { data: existing, error: existingError } = await supabase.from('stellar_accounts')
      .select('id, user_id, public_key, encrypted_secret').eq('user_id', userId)
      .setHeader('Authorization', `Bearer ${scope.token}`).maybeSingle();
    await scope.check(); scope.assertCurrent();
    if (existingError) throw new Error('Existing wallet could not be verified');
    if (existing) {
      if (existing.user_id !== userId || !existing.id || !existing.public_key || !existing.encrypted_secret) throw new Error('Existing wallet is incomplete');
      // A previous attempt may have persisted before funding failed. Never regenerate or refund it.
      return { id: existing.id, publicKey: existing.public_key, encryptedSecret: existing.encrypted_secret };
    }
    const keypair = Keypair.random();
    const publicKey = keypair.publicKey();
    const encryptedSecret = await encryptStellarSecret(keypair.secret(), userId);
    await scope.check(); scope.assertCurrent();
    const { data, error } = await supabase.from('stellar_accounts').insert({
      user_id: userId, public_key: publicKey, encrypted_secret: encryptedSecret,
      is_primary: true, account_name: 'Primary Account',
    }).select('id, user_id, public_key, encrypted_secret').setHeader('Authorization', `Bearer ${scope.token}`).single();
    await scope.check(); scope.assertCurrent();
    if (error || !data || data.user_id !== userId || data.public_key !== publicKey
      || data.encrypted_secret !== encryptedSecret || !data.id) throw new Error('Wallet persistence could not be verified');
    await fundWithFriendbot(publicKey, scope);
    await scope.check(); scope.assertCurrent();
    return { id: data.id, publicKey: data.public_key, encryptedSecret: data.encrypted_secret };
  } finally {
    scope?.close();
    creatingOwners.delete(userId);
  }
}

/** One attempt only. A dispatched request cannot be undone; no assumed balance/history is written. */
async function fundWithFriendbot(publicKey: string, scope: Awaited<ReturnType<typeof captureCreationOwner>>): Promise<void> {
  await scope.check(); scope.assertCurrent();
  const response = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  await scope.check(); scope.assertCurrent();
  if (!response.ok) throw new Error('Wallet funding could not be confirmed');
}

export async function ensureSufficientFunds(stellarAccount: StellarAccount, userId?: string): Promise<boolean> {
  let scope: Awaited<ReturnType<typeof captureCreationOwner>> | undefined;
  try {
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user || (userId !== undefined && userId !== user.id)) return false;
    scope = await captureCreationOwner(user.id);
    scope.assertCurrent();
    const { data: owned, error: ownerError } = await supabase.from('stellar_accounts')
      .select('id, user_id, public_key').eq('id', stellarAccount.id).eq('user_id', user.id)
      .setHeader('Authorization', `Bearer ${scope.token}`).maybeSingle();
    await scope.check(); scope.assertCurrent();
    if (ownerError || !owned || owned.user_id !== user.id || owned.public_key !== stellarAccount.publicKey) return false;
    const account = await server.loadAccount(stellarAccount.publicKey);
    await scope.check(); scope.assertCurrent();
    const native = account.balances.find(balance => balance.asset_type === 'native');
    if (!native || typeof native.balance !== 'string' || !/^\d+(?:\.\d{1,7})?$/.test(native.balance)) return false;
    const balance = Number(native.balance);
    if (!Number.isFinite(balance) || balance < 0) return false;
    if (balance > 5) return true;
    await fundWithFriendbot(stellarAccount.publicKey, scope);
    await scope.check(); scope.assertCurrent();
    const fundedAccount = await server.loadAccount(stellarAccount.publicKey);
    await scope.check(); scope.assertCurrent();
    const fundedNative = fundedAccount.balances.find(item => item.asset_type === 'native');
    if (!fundedNative || typeof fundedNative.balance !== 'string'
      || !/^\d+(?:\.\d{1,7})?$/.test(fundedNative.balance)) return false;
    const fundedBalance = Number(fundedNative.balance);
    return Number.isFinite(fundedBalance) && fundedBalance > 5;
  } catch {
    return false;
  } finally {
    scope?.close();
  }
}
