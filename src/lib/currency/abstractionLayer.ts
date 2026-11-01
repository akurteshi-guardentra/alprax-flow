/**
 * Currency Abstraction Layer
 * Handles conversion between fiat and XLM without exposing blockchain details
 */

import { supabase } from '@/integrations/supabase/client';

export type SupportedCurrency = 'USD' | 'EUR' | 'GBP';

/** Get current XLM exchange rates. Invalid or unavailable rates reject conversion. */
export async function getExchangeRates(): Promise<Record<SupportedCurrency, number>> {
  try {
    const response = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd,eur,gbp');
    if (response.ok !== true) throw new Error('Invalid response');
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response');
    const stellar: unknown = (data as Record<string, unknown>).stellar;
    if (!stellar || typeof stellar !== 'object' || Array.isArray(stellar)) throw new Error('Invalid response');
    const { usd, eur, gbp } = stellar as Record<string, unknown>;
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0
      || typeof eur !== 'number' || !Number.isFinite(eur) || eur <= 0
      || typeof gbp !== 'number' || !Number.isFinite(gbp) || gbp <= 0) throw new Error('Invalid response');
    return { USD: usd, EUR: eur, GBP: gbp };
  } catch {
    throw new Error('Exchange rates unavailable. Please try again.');
  }
}

/** Convert a fiat amount to XLM at seven decimal places. */
export async function convertFiatToXLM(
  fiatAmount: number,
  currency: SupportedCurrency = 'USD'
): Promise<number> {
  if (!Number.isFinite(fiatAmount) || fiatAmount < 0
    || !['USD', 'EUR', 'GBP'].includes(currency)) throw new Error('Invalid currency conversion input');
  if (fiatAmount === 0) return 0;
  const rates = await getExchangeRates();
  const xlmAmount = Number((fiatAmount / rates[currency]).toFixed(7));
  if (!Number.isFinite(xlmAmount) || xlmAmount <= 0) throw new Error('Currency conversion amount unavailable');
  return xlmAmount;
}

/** Convert an XLM amount to fiat for display at two decimal places. */
export async function convertXLMToFiat(
  xlmAmount: number,
  currency: SupportedCurrency = 'USD'
): Promise<number> {
  if (!Number.isFinite(xlmAmount) || xlmAmount < 0
    || !['USD', 'EUR', 'GBP'].includes(currency)) throw new Error('Invalid currency conversion input');
  if (xlmAmount === 0) return 0;
  const rates = await getExchangeRates();
  const fiatAmount = Number((xlmAmount * rates[currency]).toFixed(2));
  if (!Number.isFinite(fiatAmount) || fiatAmount < 0) throw new Error('Currency conversion amount unavailable');
  return fiatAmount;
}

/**
 * Get user's preferred currency from profile
 */
export async function getUserPreferredCurrency(): Promise<SupportedCurrency> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 'USD';
    
    const { data: profile } = await supabase
      .from('profiles')
      .select('preferred_currency')
      .eq('id', user.id)
      .maybeSingle();
    
    return (profile?.preferred_currency as SupportedCurrency) || 'USD';
  } catch (error) {
    return 'USD';
  }
}

/**
 * Format amount for display (always fiat)
 */
export function formatFiatAmount(amount: number, currency: SupportedCurrency = 'USD'): string {
  const symbols: Record<SupportedCurrency, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
  };
  
  return `${symbols[currency]}${amount.toFixed(2)}`;
}

/**
 * Generate user-friendly confirmation ID
 */
export function generateConfirmationId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = 'CNF-';
  for (let i = 0; i < 10; i++) {
    id += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return id;
}

/**
 * Generate user-friendly account ID
 */
export function generateAccountId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = 'ALF-';
  for (let i = 0; i < 8; i++) {
    id += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return id;
}
