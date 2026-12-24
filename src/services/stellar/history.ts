
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

type StellarTransactionTable = Database['public']['Tables']['stellar_transactions'];

export const getStellarTransactions = async (userId: string) => {
  try {
    const { data: stellarTransactions, error } = await supabase
      .from('stellar_transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching stellar transactions:', error);
      return [];
    }

    return stellarTransactions || [];
  } catch (error) {
    console.error('Error getting stellar transactions:', error);
    return [];
  }
};

export const transformStellarTransactionToTransaction = (stellarTx: StellarTransactionTable['Row']) => {
  return {
    id: stellarTx.id,
    amount: stellarTx.amount,
    currency: stellarTx.from_asset,
    description: stellarTx.memo || 'Stellar transaction',
    type: stellarTx.transaction_type,
    status: stellarTx.status,
    date: stellarTx.created_at,
    category: stellarTx.transfer_category || 'transfer',
    user_id: stellarTx.user_id,
    created_at: stellarTx.created_at,
    // Map recipient info from stellar transaction
    recipient_name: stellarTx.recipient_name,
    recipient_country: stellarTx.recipient_country,
    transfer_purpose: stellarTx.transfer_purpose,
    fees_saved: stellarTx.fees_saved || 0,
    stellar_tx_hash: stellarTx.stellar_tx_hash
  };
};

export const getTransactionHistory = async (userId: string) => {
  try {
    const stellarTransactions = await getStellarTransactions(userId);
    const transactionHistory = stellarTransactions.map(transformStellarTransactionToTransaction);
    return transactionHistory;
  } catch (error) {
    console.error('Error getting transaction history:', error);
    return [];
  }
};

/** Owner-wide history: legacy rows have no account/public-key attribution column. */
export const getEnhancedTransactionHistory = async (publicKey: string, expectedOwnerId?: string) => {
  try {
    if (typeof publicKey !== 'string' || !publicKey.trim()) throw new Error('Account unavailable');
    const { data: auth, error: authError } = await supabase.auth.getUser();
    const ownerId = auth.user?.id;
    if (authError || !ownerId || (expectedOwnerId !== undefined && expectedOwnerId !== ownerId)) throw new Error('Account unavailable');
    const { data: account, error: accountError } = await supabase.from('stellar_accounts')
      .select('user_id, public_key').eq('user_id', ownerId).eq('public_key', publicKey).maybeSingle();
    if (accountError || !account || account.user_id !== ownerId || account.public_key !== publicKey) throw new Error('Account unavailable');
    const { data: transactions, error } = await supabase.from('stellar_transactions').select('*')
      .eq('user_id', ownerId).order('created_at', { ascending: false });
    if (error || !Array.isArray(transactions) || transactions.some(row => row.user_id !== ownerId)) throw new Error('History unavailable');
    return transactions;
  } catch {
    throw new Error('Unable to load transaction history');
  }
};

export const getTransactionDetails = async (transactionId: string) => {
  try {
    const { data: stellarTransaction, error } = await supabase
      .from('stellar_transactions')
      .select('*')
      .eq('id', transactionId)
      .single();

    if (error) {
      console.error('Error fetching stellar transaction:', error);
      return null;
    }

    if (!stellarTransaction) {
      console.log('Stellar transaction not found');
      return null;
    }

    return transformStellarTransactionToTransaction(stellarTransaction);
  } catch (error) {
    console.error('Error getting transaction details:', error);
    return null;
  }
};

// Add missing functions
export const trackTransaction = async (transactionData: StellarTransactionTable['Insert']) => {
  try {
    const { data, error } = await supabase
      .from('stellar_transactions')
      .insert(transactionData)
      .select()
      .single();

    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Error tracking transaction:', error);
    throw error;
  }
};

export const updateTransactionTimeline = async (transactionId: string, timelineData: Pick<StellarTransactionTable['Update'], 'status' | 'completed_at'>) => {
  try {
    // Since timeline is not a column in the stellar_transactions table,
    // we'll update the status and any other relevant fields instead
    const { error } = await supabase
      .from('stellar_transactions')
      .update({ 
        status: timelineData.status || 'completed',
        completed_at: timelineData.completed_at || new Date().toISOString()
      })
      .eq('id', transactionId);

    if (error) throw error;
    return true;
  } catch (error) {
    console.error('Error updating transaction timeline:', error);
    return false;
  }
};

// Fix the StellarTransaction type reference
export interface StellarTransaction {
  id: string;
  user_id: string;
  stellar_tx_hash: string;
  transaction_type: string;
  amount: number;
  from_asset: string;
  to_asset: string;
  fee: number;
  memo?: string;
  status: string;
  created_at: string;
  completed_at?: string;
  error_message?: string;
  recipient_name?: string;
  recipient_country?: string;
  transfer_purpose?: string;
  transfer_category?: string;
  fees_saved?: number;
}

// Update the function signature
export const enrichTransactionWithRecipientData = async (transaction: StellarTransaction): Promise<StellarTransaction> => {
  return transaction;
};
