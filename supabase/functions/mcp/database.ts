/** The only four questions this server can put to the database. None of them changes anything about money. */
export interface AssistantDatabase {
  swapCode(code: string, assistant: string, address: string, verifier: string): Promise<KeyPair | null>;
  renew(key: string, assistant: string): Promise<KeyPair | { closed: true } | null>;
  check(key: string): Promise<'ok' | 'closed' | 'slow_down' | null>;
  read(key: string, what: 'profile' | 'wallet' | 'people' | 'payments', limit?: number): Promise<unknown>;
}
export interface KeyPair { read: string; renew: string; seconds: number }

export function connectDatabase(supabaseUrl: string, serviceKey: string): AssistantDatabase {
  const ask = async (name: string, values: Record<string, unknown>) => {
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/${name}`, {
      method: 'POST', signal: AbortSignal.timeout(8_000), body: JSON.stringify(values),
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    });
    if (!response.ok) throw new Error('Database unavailable');
    return await response.json();
  };
  return {
    swapCode: (code, assistant, address, verifier) =>
      ask('assistant_swap_code', { p_code: code, p_assistant: assistant, p_address: address, p_verifier: verifier }),
    renew: (key, assistant) => ask('assistant_renew', { p_key: key, p_assistant: assistant }),
    check: key => ask('assistant_check', { p_key: key }),
    read: (key, what, limit) => ask('assistant_read', { p_key: key, p_what: what, ...(limit === undefined ? {} : { p_limit: limit }) }),
  };
}

/** The euros in an account on Stellar's test network, as text, or null while it holds none. */
export async function readBalance(address: string, issuer: string): Promise<string | null> {
  const response = await fetch(`https://horizon-testnet.stellar.org/accounts/${encodeURIComponent(address)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Balance unavailable');
  const account = await response.json() as { account_id?: string; balances?: { asset_code?: string; asset_issuer?: string; balance: string }[] } | null;
  if (account?.account_id !== address || !Array.isArray(account.balances)) throw new Error('Balance unavailable');
  const line = account.balances.find(balance => balance.asset_code === 'EUR' && balance.asset_issuer === issuer);
  if (!line) return null;
  if (!/^\d+\.\d{7}$/.test(line.balance)) throw new Error('Balance unavailable');
  return line.balance.slice(0, -5); // Never more than there is: 1.999 shows as 1.99.
}
