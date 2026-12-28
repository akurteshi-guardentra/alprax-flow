import { euroIssuer } from '@/services/stellar/euro-config';
import { readAccount } from './read-account';

/** The euros in an account, or null while it can't hold any yet. Throws when the ledger can't answer. */
export async function readEuros(publicKey: string): Promise<number | null> {
  try {
    const { balances, signers } = await readAccount(publicKey);
    const line = balances.find(balance => 'asset_code' in balance && balance.asset_code === 'EUR'
      && balance.asset_issuer === euroIssuer && balance.is_authorized);
    if (!line || !signers?.some(signer => signer.key === euroIssuer)) return null;
    if (!/^\d+(\.\d{1,7})?$/.test(line.balance)) throw new Error('Balance unavailable');
    return Number(line.balance);
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status === 404) return null;
    throw error;
  }
}
