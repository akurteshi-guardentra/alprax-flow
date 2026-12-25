import { afterEach, describe, expect, it, vi } from 'vitest';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { isAccountAddress } from '@/lib/stellar/address';
import { readAccount } from '@/lib/stellar/read-account';

describe('isAccountAddress', () => {
  it('gives the same answer as the SDK, also for one wrong character', () => {
    for (let n = 0; n < 40; n++) {
      const key = Keypair.random().publicKey();
      expect(isAccountAddress(key)).toBe(true);
      const at = 1 + n % 55;
      const wrong = key.slice(0, at) + (key[at] === 'A' ? 'B' : 'A') + key.slice(at + 1);
      expect(isAccountAddress(wrong)).toBe(false);
      expect(StrKey.isValidEd25519PublicKey(wrong)).toBe(false);
    }
  });
  it.each([undefined, null, 7, '', 'G', 'G' + 'A'.repeat(55), Keypair.random().secret(), ` ${Keypair.random().publicKey()}`, Keypair.random().publicKey().toLowerCase()])('refuses %#', value => {
    expect(isAccountAddress(value)).toBe(false);
  });
});

describe('readAccount', () => {
  afterEach(() => vi.unstubAllGlobals());
  const key = Keypair.random().publicKey();
  const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('reads the account from the test network', async () => {
    const account = { id: key, account_id: key, balances: [{ asset_type: 'native', balance: '5.0000000' }] };
    answer(account);
    await expect(readAccount(key)).resolves.toEqual(account);
    expect(fetch).toHaveBeenCalledWith(`https://horizon-testnet.stellar.org/accounts/${key}`, expect.anything());
  });
  it('says 404 only when the network does', async () => {
    answer({}, 404);
    await expect(readAccount(key)).rejects.toMatchObject({ response: { status: 404 } });
    answer({}, 503);
    await expect(readAccount(key)).rejects.toMatchObject({ response: { status: 503 } });
  });
  it.each([null, {}, { account_id: 'someone-else', balances: [] }, { account_id: key }])('refuses an answer that is not this account (%#)', async body => {
    answer(body);
    await expect(readAccount(key)).rejects.toThrow('Account unavailable');
  });
});
