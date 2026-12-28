/**
 * User-Facing Account Service
 * Manages accounts without exposing Stellar details
 */

import { supabase } from '@/integrations/supabase/client';
import { readEuros } from '@/lib/stellar/read-euros';
import { eurosEnabled } from '@/services/stellar/euro-config';
import type { captureCreationOwner as CaptureCreationOwner } from '@/lib/stellar/enhanced-account';
import { generateAccountId, type SupportedCurrency } from '@/lib/currency/abstractionLayer';

export interface UserAccount {
  accountId: string; // User-friendly ID (ALF-XXXXXXXX)
  balance: number; // Fiat amount
  currency: SupportedCurrency;
  createdAt: string;
  status: 'active' | 'pending' | 'inactive';
}

const creatingOwners = new Set<string>();

export class AbstractAccountService {
  /**
   * Create account for new user
   * Stellar account creation happens silently
   */
  static async createAccount(userId: string, isCurrent: () => boolean = () => true): Promise<UserAccount> {
    if (creatingOwners.has(userId)) throw new Error('Wallet creation already in progress');
    creatingOwners.add(userId);
    let scope: Awaited<ReturnType<typeof CaptureCreationOwner>> | undefined;
    try {
      // Loaded here, because it brings the whole Stellar SDK and most visits never create an account.
      const { captureCreationOwner, createStellarAccountForUser } = await import('@/lib/stellar/enhanced-account');
      scope = await captureCreationOwner(userId, isCurrent);
      scope.assertCurrent();
      const { data: profile, error: profileError } = await supabase.from('profiles')
        .select('id, user_account_id, full_name, country').eq('id', userId)
        .setHeader('Authorization', `Bearer ${scope.token}`).single();
      await scope.check(); scope.assertCurrent();
      if (profileError || !profile || profile.id !== userId) throw new Error('Account profile unavailable');
      const wallet = await createStellarAccountForUser(userId, scope.current);
      await scope.check(); scope.assertCurrent();
      if (eurosEnabled) {
        const { browserEuros } = await import('@/services/stellar/euro-client');
        await browserEuros().open(userId, wallet.publicKey);
        await scope.check(); scope.assertCurrent();
      }
      // Preserve an existing identifier when resuming a partially completed attempt.
      if (!profile.user_account_id) {
        const accountId = generateAccountId();
        const { data: updated, error } = await supabase.from('profiles')
          .update({ user_account_id: accountId }).eq('id', userId).is('user_account_id', null)
          .select('id, user_account_id').setHeader('Authorization', `Bearer ${scope.token}`).single();
        await scope.check(); scope.assertCurrent();
        if (error || updated?.id !== userId || updated.user_account_id !== accountId) throw new Error('Account profile update unavailable');
      }
      await this.fillProfile(userId, profile, scope.token);
      await scope.check(); scope.assertCurrent();
      const account = await this.getAccount(userId);
      await scope.check(); scope.assertCurrent();
      if (!account || account.accountId === 'N/A') throw new Error('Account setup could not be confirmed');
      return account;
    } finally {
      scope?.close();
      creatingOwners.delete(userId);
    }
  }
  /**
   * Copies the name and country given at sign-up to the profile, where others find them.
   * Never replaces what is there. Without them people only see an email or @username.
   */
  private static async fillProfile(userId: string, profile: { full_name: string | null; country: string | null }, token: string): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (user?.id !== userId) return;
    const said = (key: string) => { const value: unknown = user.user_metadata?.[key]; return typeof value === 'string' ? value.trim().slice(0, 100) : ''; };
    const name = [said('first_name'), said('last_name')].filter(Boolean).join(' '), country = said('country');
    const missing = { ...(!profile.full_name?.trim() && name ? { full_name: name } : {}), ...(!profile.country && country ? { country } : {}) };
    if (Object.keys(missing).length === 0) return;
    // A failure leaves them to be typed in under "Your details". The account works without them.
    const { error } = await supabase.from('profiles').update(missing).eq('id', userId).setHeader('Authorization', `Bearer ${token}`);
    if (error) console.warn('Profile details not filled in');
  }

  /** Whether setup has finished. Accounts from before the test euros have to finish it again. */
  static async isReady(userId: string): Promise<boolean> {
    const [profile, wallet] = await Promise.all([
      supabase.from('profiles').select('user_account_id').eq('id', userId).maybeSingle(),
      supabase.from('stellar_accounts').select('user_id, public_key').eq('user_id', userId)
        .order('is_primary', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (profile.error || wallet.error) throw new Error('Account unavailable');
    if (!profile.data?.user_account_id || wallet.data?.user_id !== userId) return false;
    return !eurosEnabled || await readEuros(wallet.data.public_key) !== null;
  }

  /**
   * Get account details for user
   */
  static async getAccount(userId?: string): Promise<UserAccount | null> {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user || (userId !== undefined && userId !== user.id)) {
        throw new Error('Account owner verification failed');
      }
      const targetUserId = user.id;
      
      // Get profile with account ID and preferred currency
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('user_account_id')
        .eq('id', targetUserId)
        .maybeSingle();
      
      if (profileError) throw new Error('Account profile unavailable');

      // Get Stellar account (hidden)
      const { data: stellarAccount, error: accountError } = await supabase
        .from('stellar_accounts')
        .select('public_key, created_at')
        .eq('user_id', targetUserId)
        .order('is_primary', { ascending: false })
        .limit(1)
        .maybeSingle();
      
      if (accountError) throw new Error('Account unavailable');
      if (!stellarAccount) return null;
      
      const balance = eurosEnabled ? await readEuros(stellarAccount.public_key) : 0;
      if (balance === null) return null; // It can't hold money yet, so setup isn't finished.

      return {
        accountId: profile?.user_account_id || 'N/A',
        balance,
        currency: 'EUR',
        createdAt: stellarAccount.created_at,
        status: 'active',
      };
    } catch (error) {
      throw new Error('Failed to load account');
    }
  }
  
  /**
   * Update user's preferred currency
   */
  static async updatePreferredCurrency(
    userId: string, 
    currency: SupportedCurrency,
    isCurrent: () => boolean = () => true
  ): Promise<boolean> {
    try {
      if (!isCurrent() || !['USD', 'EUR', 'GBP'].includes(currency)) return false;
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (!isCurrent() || authError || !user || user.id !== userId) return false;
      const { error } = await supabase
        .from('profiles')
        .update({ preferred_currency: currency })
        .eq('id', userId);
      
      return !error;
    } catch (error) {
      console.error('Error updating preferred currency');
      return false;
    }
  }
}
