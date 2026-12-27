import type { MoneyRate } from '@/lib/transfer-display';
import type { FiatRates } from './useFiatQuote';
import { useUserAccount } from './useUserAccount';

/** Today's rate in the currency the person's own balance is shown in, so amounts match on every screen. */
export function useMoneyRate(rates: FiatRates): MoneyRate {
  const { account, isLoading } = useUserAccount();
  const currency = account?.currency ?? 'EUR';
  // Until the currency is known, show no amount rather than one that then changes.
  return { currency, rate: isLoading ? 0 : rates[currency] };
}
