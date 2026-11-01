import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { Tables } from '@/integrations/supabase/types';

const intentIdPattern = /^pi_[a-zA-Z0-9]{10,100}$/;
const orderIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const providerStatuses = new Set(['requires_payment_method','requires_confirmation','requires_action','processing','requires_capture','succeeded','canceled']);
const currencies = new Set(['usd','eur','gbp','cad','aud','jpy','chf','zar','ngn','kes','ghs']);
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid response from payment service');
  return value as Record<string, unknown>;
}

export interface StripePaymentIntent {
  clientSecret: string;
  paymentIntentId: string;
  orderId: string;
}

export interface PaymentResult {
  success: boolean;
  status?: string;
  orderId?: string;
  amount?: number;
  currency?: string;
  error?: string;
}

export class StripePaymentService {
  /**
   * Create a payment intent using Supabase edge function
   */
  static async createPaymentIntent(
    amount: number,
    currency = 'usd',
    description?: string,
    metadata?: Record<string, string>
  ): Promise<StripePaymentIntent | null> {
    try {
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000
        || typeof currency !== 'string' || !currencies.has(currency)
        || (description !== undefined && (typeof description !== 'string' || description.length > 500))) {
        throw new Error('Invalid payment request');
      }
      if (metadata !== undefined) {
        const values = record(metadata);
        if (Object.values(values).some(value => typeof value !== 'string') || JSON.stringify(values).length > 2000) {
          throw new Error('Invalid payment metadata');
        }
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }

      const { data, error } = await supabase.functions.invoke('create-payment-intent', {
        body: {
          amount,
          currency,
          description,
          metadata
        }
      });

      if (error) {
        console.error('Error creating payment intent:');
        throw new Error(error.message || 'Failed to create payment intent');
      }

      const response = record(data);
      if (typeof response.clientSecret !== 'string' || !response.clientSecret.trim()
        || typeof response.paymentIntentId !== 'string' || !intentIdPattern.test(response.paymentIntentId)
        || typeof response.orderId !== 'string' || !orderIdPattern.test(response.orderId)) {
        throw new Error('Invalid response from payment service');
      }

      return {
        clientSecret: response.clientSecret,
        paymentIntentId: response.paymentIntentId,
        orderId: response.orderId
      };
    } catch (error) {
      console.error('Error creating payment intent:');
      const message = 'Failed to create payment intent';
      toast.error(message);
      return null;
    }
  }

  /**
   * Confirm payment using Supabase edge function
   */
  static async confirmPayment(
    paymentIntentId: string,
    orderId: string
  ): Promise<PaymentResult> {
    try {
      if (typeof paymentIntentId !== 'string' || !intentIdPattern.test(paymentIntentId)
        || typeof orderId !== 'string' || !orderIdPattern.test(orderId)) throw new Error('Invalid payment identifiers');
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }

      const { data, error } = await supabase.functions.invoke('confirm-payment', {
        body: {
          paymentIntentId,
          orderId
        }
      });

      if (error) {
        console.error('Error confirming payment:');
        throw new Error(error.message || 'Failed to confirm payment');
      }

      const response = record(data);
      if (typeof response.success !== 'boolean' || typeof response.status !== 'string'
        || !providerStatuses.has(response.status) || response.success !== (response.status === 'succeeded')
        || response.orderId !== orderId || typeof response.amount !== 'number'
        || !Number.isFinite(response.amount) || response.amount <= 0 || response.amount > 1000000
        || typeof response.currency !== 'string' || !currencies.has(response.currency)) {
        throw new Error('Invalid response from payment service');
      }
      return {
        success: response.success, status: response.status, orderId,
        amount: response.amount, currency: response.currency,
        error: response.success ? undefined : 'Payment was not confirmed',
      };
    } catch (error) {
      console.error('Error confirming payment:');
      const message = 'Payment confirmation requires verification';
      return {
        success: false,
        error: message
      };
    }
  }

  /**
   * Get user's orders/payment history
   */
  static async getPaymentHistory(): Promise<Tables<'orders'>[]> {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];

      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching payment history:');
        return [];
      }

      return data || [];
    } catch (error) {
      console.error('Error fetching payment history:');
      return [];
    }
  }
}
