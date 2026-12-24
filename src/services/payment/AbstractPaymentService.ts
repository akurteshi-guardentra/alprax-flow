/**
 * User-Facing Payment Service
 * Handles payments in fiat currency, hiding all XLM/Stellar operations
 */

import { supabase } from '@/integrations/supabase/client';
import { 
  convertXLMToFiat, 
  getUserPreferredCurrency,
  type SupportedCurrency 
} from '@/lib/currency/abstractionLayer';

export interface UserPaymentParams {
  recipientId: string; // User ID or email
  amount: number; // Fiat amount
  currency?: SupportedCurrency;
  memo?: string;
}

export interface UserPaymentResult {
  success: boolean;
  confirmationId?: string;
  timestamp: string;
  error?: string;
}

export class AbstractPaymentService {
  /** Legacy sending is contained until owner/source binding and safe retries are implemented. */
  static async sendPayment(_params: UserPaymentParams): Promise<UserPaymentResult> {
    return {
      success: false,
      error: 'Payments are temporarily unavailable. Please try again later.',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Resolve recipient identifier to Stellar address
   * @param identifier - User ID, email, or account ID
   * @returns Stellar public key (internal use only)
   */
  private static async resolveRecipientAddress(identifier: string): Promise<string | null> {
    try {
      // Try as UUID first (user ID)
      const { data: accountByUserId } = await supabase
        .from('stellar_accounts')
        .select('public_key')
        .eq('user_id', identifier)
        .order('is_primary', { ascending: false })
        .limit(1)
        .single();
      
      if (accountByUserId) return accountByUserId.public_key;
      
      // Try as email
      const { data: emailResp } = await supabase.functions.invoke('find-user-by-email', {
        body: { email: identifier },
      });
      const userByEmail = emailResp?.data as Array<{ user_id: string }> | undefined;
      
      if (userByEmail && userByEmail.length > 0) {
        const userId = userByEmail[0].user_id;

        const { data: accountByEmail } = await supabase
          .from('stellar_accounts')
          .select('public_key')
          .eq('user_id', userId)
          .order('is_primary', { ascending: false })
          .limit(1)
          .single();
        
        if (accountByEmail) return accountByEmail.public_key;
      }
      
      // Try as Stellar address directly (fallback)
      if (identifier.startsWith('G') && identifier.length === 56) {
        return identifier;
      }
      
      return null;
    } catch (error) {
      console.error('Error resolving recipient address:', error);
      return null;
    }
  }
  
  /**
   * Get user's balance in fiat currency
   */
  static async getBalance(userId?: string): Promise<{ amount: number; currency: SupportedCurrency }> {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const targetUserId = userId || user?.id;
      
      if (!targetUserId) throw new Error('User not authenticated');
      
      // Get Stellar account
      const { data: account } = await supabase
        .from('stellar_accounts')
        .select('public_key')
        .eq('user_id', targetUserId)
        .order('is_primary', { ascending: false })
        .limit(1)
        .single();
      
      if (!account) return { amount: 0, currency: 'USD' };
      
      // Get XLM balance from network (hidden)
      const { getBalance } = await import('@/lib/stellar/utils');
      const balances = await getBalance(account.public_key);
      const xlmBalance = balances.find(b => b.asset === 'XLM');
      
      if (!xlmBalance) return { amount: 0, currency: 'USD' };
      
      // Convert to fiat
      const userCurrency = await getUserPreferredCurrency();
      const fiatAmount = await convertXLMToFiat(parseFloat(xlmBalance.balance), userCurrency);
      
      return {
        amount: fiatAmount,
        currency: userCurrency,
      };
    } catch (error) {
      console.error('Error getting balance:', error);
      return { amount: 0, currency: 'USD' };
    }
  }
}
