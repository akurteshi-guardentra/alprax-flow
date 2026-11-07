import { useEffect, useState } from 'react';

/** Public display quote only; no account, payment, or security-analysis dependencies. */
export function useFiatQuote() {
  const [fiatRate, setFiatRate] = useState(0);
  // Zero remains the existing unavailable-rate sentinel for display consumers.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const fetchRate = async () => {
      try {
        const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=eur,usd", { signal: controller.signal });
        if (!active || !response.ok) return;
        const data: unknown = await response.json();
        if (!active) return;
        const stellar = data && typeof data === 'object' && !Array.isArray(data) && 'stellar' in data ? data.stellar : null;
        const rate = stellar && typeof stellar === 'object' && !Array.isArray(stellar) && 'eur' in stellar ? stellar.eur : null;
        if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) setFiatRate(rate);
      } catch {
        if (active) setFiatRate(0);
      }
    };
    void fetchRate();
    return () => { active = false; controller.abort(); };
  }, []);

  return { fiatRate, defaultFiat: 'EUR' };
}
