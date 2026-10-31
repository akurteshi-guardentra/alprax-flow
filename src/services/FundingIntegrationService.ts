import { supabase } from '@/integrations/supabase/client';
import { StripePaymentService } from './StripePaymentService';
import { toast } from 'sonner';

export class FundingIntegrationService {
  /**
   * Create a payment intent for funding account
   */
  static async createFundingPaymentIntent(amountCents: number, description = 'Add funds to account') {
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new Error('Funding amount must be a positive integer in cents');
    }
    try {
      const paymentIntent = await StripePaymentService.createPaymentIntent(
        amountCents / 100, // USD cents to the endpoint's major-unit contract
        'usd',
        description,
        { type: 'account_funding' }
      );

      if (!paymentIntent) {
        throw new Error('Failed to create payment intent');
      }

      return paymentIntent;
    } catch (error) {
      console.error('Error creating funding payment intent:', error);
      throw error;
    }
  }

  /**
   * Confirm provider payment without fabricating a wallet credit
   */
  static async processSuccessfulFunding(paymentIntentId: string, orderId: string, _amountCents: number) {
    try {
      // First confirm the payment with Stripe
      const paymentResult = await StripePaymentService.confirmPayment(paymentIntentId, orderId);
      
      if (paymentResult.success !== true) {
        throw new Error(paymentResult.error || 'Payment confirmation failed');
      }

      // Provider confirmation does not prove a wallet credit or Stellar settlement.
      // Only a server-owned atomic settlement path may create financial records.
      return {
        success: false as const,
        paymentConfirmed: true as const,
        status: 'pending_settlement' as const,
      };
    } catch (error) {
      console.error('Error processing successful funding:', error);
      toast.error('Failed to process funding. Please contact support.');
      throw error;
    }
  }

  /**
   * Get funding transaction history
   */
  static async getFundingHistory() {
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) {
        throw new Error('User not authenticated');
      }

      const { data, error } = await supabase
        .from('stellar_transactions')
        .select('*')
        .eq('user_id', user.user.id)
        .eq('from_asset', 'USD')
        .eq('to_asset', 'XLM')
        .order('created_at', { ascending: false });

      if (error) throw error;

      return data || [];
    } catch (error) {
      console.error('Error fetching funding history:', error);
      return [];
    }
  }
}