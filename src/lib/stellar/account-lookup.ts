import { isAccountNotFound } from '@/services/stellar/result-code-error';
import { server } from './config';

export const ACCOUNT_LOOKUP_UNAVAILABLE =
  "Couldn't check this account right now. Check your connection and try again.";

/**
 * Whether an account exists on the network. Rejects when Horizon gave no answer
 * (offline, timeout, rate limit, server error), because that says nothing about
 * the account and must not lead to an offer to fund it.
 */
export async function accountExists(address: string): Promise<boolean> {
  try {
    await server.loadAccount(address);
    return true;
  } catch (error) {
    if (isAccountNotFound(error)) return false;
    throw new Error(ACCOUNT_LOOKUP_UNAVAILABLE);
  }
}
