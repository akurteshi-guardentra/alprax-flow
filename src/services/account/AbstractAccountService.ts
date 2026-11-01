/**
 * User-Facing Account Service
 * Manages accounts without exposing Stellar details
 */

import { supabase } from '@/integrations/supabase/client';
import { createStellarAccountForUser } from '@/lib/stellar/enhanced-account';
import { 
  convertXLMToFiat, 
  getUserPreferredCurrency,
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

export class AbstractAccountService {
  /**
   * Create account for new user
   * Stellar account creation happens silently
   */
  static async createAccount(userId: string): Promise<UserAccount> {
    try {
      // 1. Create Stellar account (hidden operation)
      console.log('[INTERNAL] Creating Stellar account...');
      const stellarAccount = await createStellarAccountForUser(userId);
      
      // 2. Generate user-friendly account ID
      const accountId = generateAccountId();
      
      // 3. Update profile with account ID
      await supabase
        .from('profiles')
        .update({ user_account_id: accountId })
        .eq('id', userId);
      
      // 4. Get initial balance (should be ~10,000 XLM from friendbot)
      const { getBalance } = await import('@/lib/stellar/utils');
      const balances = await getBalance(stellarAccount.publicKey);
      const xlmBalance = balances.find(b => b.asset === 'XLM');
      
      const userCurrency = await getUserPreferredCurrency();
      const fiatBalance = xlmBalance 
        ? await convertXLMToFiat(parseFloat(xlmBalance.balance), userCurrency)
        : 0;
      
      // 5. Return user-friendly account details
      return {
        accountId,
        balance: fiatBalance,
        currency: userCurrency,
        createdAt: new Date().toISOString(),
        status: 'active',
      };
    } catch (error) {
      console.error('Error creating account:', error);
      throw new Error('Failed to create account');
    }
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
