
import { isAccountNotFound } from '@/services/stellar/result-code-error';
import { accountExists } from './account-lookup';
import { server } from './config';

/**
 * Fetch account balance from Stellar network
 * @param publicKey - Stellar public key to query
 * @returns Array of balances for different assets
 */
export async function getBalance(publicKey: string): Promise<{ asset: string; balance: string }[]> {
  try {
    console.log(`Fetching balance for: ${publicKey}`);
    const account = await server.loadAccount(publicKey);
    console.log('Account loaded successfully');
    
    return account.balances.map(balance => ({
      asset: 'asset_code' in balance ? balance.asset_code : balance.asset_type === 'native' ? 'XLM' : balance.asset_type,
      balance: balance.balance,
    }));
  } catch (error) {
    console.error('Error getting balance:', error);
    // Check if the error is because the account doesn't exist on the network
    if (isAccountNotFound(error)) {
      console.log('Account not found on network, likely needs funding');
    }
    return [];
  }
}

/**
 * Check if a Stellar address exists on the network
 * @param address - Stellar public key to verify
 * @returns true if account exists, false if it doesn't; rejects if the network can't answer
 */
export async function checkAddressExists(address: string): Promise<boolean> {
  return accountExists(address);
}
