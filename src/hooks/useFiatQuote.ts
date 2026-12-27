import { useEffect, useState } from 'react';
import type { MoneyCurrency } from '@/lib/transfer-display';

export type FiatRates = Record<MoneyCurrency, number>;
const NO_RATES: FiatRates = { EUR: 0, USD: 0, GBP: 0 };

/** Public display quote only; no account, payment, or security-analysis dependencies. */
export function useFiatQuote() {
  const [fiatRates, setFiatRates] = useState(NO_RATES);
  // Zero remains the existing unavailable-rate sentinel for display consumers.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const fetchRate = async () => {
      try {
        const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=eur,usd,gbp", { signal: controller.signal });
        if (!active || !response.ok) return;
        const data: unknown = await response.json();
        if (!active) return;
        const stellar = data && typeof data === 'object' && !Array.isArray(data) && 'stellar' in data ? data.stellar : null;
        if (!stellar || typeof stellar !== 'object' || Array.isArray(stellar)) return;
        const read = (key: string) => {
          const rate: unknown = Reflect.get(stellar, key);
          return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 0;
        };
        setFiatRates({ EUR: read('eur'), USD: read('usd'), GBP: read('gbp') });
      } catch {
        if (active) setFiatRates(NO_RATES);
      }
    };
    void fetchRate();
    return () => { active = false; controller.abort(); };
  }, []);

  return { fiatRate: fiatRates.EUR, fiatRates, defaultFiat: 'EUR' };
}
