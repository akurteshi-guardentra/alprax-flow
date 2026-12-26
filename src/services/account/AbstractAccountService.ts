/**
 * User-Facing Account Service
 * Manages accounts without exposing Stellar details
 */

import { supabase } from '@/integrations/supabase/client';
import type { captureCreationOwner as CaptureCreationOwner } from '@/lib/stellar/enhanced-account';
import { 
  convertXLMToFiat, 

  generateAccountId,
  type SupportedCurrency 
} from '@/lib/currency/abstractionLayer';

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
        .select('id, user_account_id').eq('id', userId)
        .setHeader('Authorization', `Bearer ${scope.token}`).single();
      await scope.check(); scope.assertCurrent();
      if (profileError || !profile || profile.id !== userId) throw new Error('Account profile unavailable');
      await createStellarAccountForUser(userId, scope.current);
      await scope.check(); scope.assertCurrent();
      // Preserve an existing identifier when resuming a partially completed attempt.
      if (!profile.user_account_id) {
        const accountId = generateAccountId();
        const { data: updated, error } = await supabase.from('profiles')
          .update({ user_account_id: accountId }).eq('id', userId).is('user_account_id', null)
          .select('id, user_account_id').setHeader('Authorization', `Bearer ${scope.token}`).single();
        await scope.check(); scope.assertCurrent();
        if (error || updated?.id !== userId || updated.user_account_id !== accountId) throw new Error('Account profile update unavailable');
      }
      const account = await this.getAccount(userId);
      await scope.check(); scope.assertCurrent();
      if (!account || account.accountId === 'N/A') throw new Error('Account setup could not be confirmed');
      return account;
    } finally {
      scope?.close();
      creatingOwners.delete(userId);
    }
  }
  /** Whether setup has finished. Unlike getAccount, it needs no balance or exchange rate. */
  static async isReady(userId: string): Promise<boolean> {
    const [profile, wallet] = await Promise.all([
      supabase.from('profiles').select('user_account_id').eq('id', userId).maybeSingle(),
      supabase.from('stellar_accounts').select('user_id').eq('user_id', userId).limit(1).maybeSingle(),
    ]);
    if (profile.error || wallet.error) throw new Error('Account unavailable');
    return !!profile.data?.user_account_id && wallet.data?.user_id === userId;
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
        .select('user_account_id, preferred_currency')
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
      
      // Get balance from network (hidden)
      const { getBalance } = await import('@/lib/stellar/utils');
      const balances = await getBalance(stellarAccount.public_key);
      const xlmBalance = balances.find(b => b.asset === 'XLM');
      
      const currency = profile?.preferred_currency;
      const userCurrency: SupportedCurrency = currency === 'EUR' || currency === 'GBP' ? currency : 'USD';
      if (!xlmBalance || typeof xlmBalance.balance !== 'string'
        || !/^\d+(?:\.\d{1,7})?$/.test(xlmBalance.balance)) throw new Error('Account balance unavailable');
      const amount = Number(xlmBalance.balance);
      if (!Number.isFinite(amount) || amount < 0) throw new Error('Invalid account balance');
      const fiatBalance = amount === 0 ? 0 : await convertXLMToFiat(amount, userCurrency);
      if (!Number.isFinite(fiatBalance) || fiatBalance < 0) throw new Error('Invalid converted balance');
      
      return {
        accountId: profile?.user_account_id || 'N/A',
        balance: fiatBalance,
        currency: userCurrency,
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
