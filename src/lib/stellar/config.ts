
import { Horizon, Networks } from '@stellar/stellar-sdk';

// Testnet only. Protocol 30 ledgers need @stellar/stellar-sdk 17.4 or later.
export const horizonUrl = 'https://horizon-testnet.stellar.org';
export const server = new Horizon.Server(horizonUrl);
export const networkPassphrase = Networks.TESTNET;

export async function getBaseFee(): Promise<string> {
  try {
    const feeStats = await server.feeStats();
    return feeStats.last_ledger_base_fee || '100';
  } catch (error) {
    console.warn('Failed to fetch dynamic fees, using default:', error);
    return '100'; // Fallback to 100 stroops
  }
}
