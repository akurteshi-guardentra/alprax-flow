
import { server, networkPassphrase, horizonUrl, getBaseFee } from '@/lib/stellar/config';

// Mainnet activation requires a separately reviewed implementation and approval.
// Build mode and environment typos must never select another network.
export { server, getBaseFee };
export const network = networkPassphrase;

// Export configuration properties
export const config = {
  isTestnet: true,
  horizonUrl,
  networkPassphrase: network,
  defaultFee: '100', // Fallback fee in stroops
  getBaseFee,
};
