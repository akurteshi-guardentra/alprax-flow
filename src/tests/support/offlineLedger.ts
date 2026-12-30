import { FeeBumpTransaction, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Network } from '@/services/real-money/network';
import { amountOf, units } from '@/services/real-money/transaction';

type Entry = { xlm: bigint; euros: bigint | null; sequence: bigint; signers: Map<string, number>; entries: number };

/** Just enough of Horizon for the real-money test: accounts, two-key signatures, a market
 * with a fixed price, sequence numbers and time limits. */
export function createOfflineLedger(network: Network, start: number) {
  const accounts = new Map<string, Entry>(), done = new Map<string, { successful: boolean; ledger: number }>();
  const ledger = { now: start, /** XLM for one euro, in cents. */ ask: 400n, bid: 396n, dropSubmit: false, number: 100, submitted: [] as Transaction[], accounts, done,
    fund(id: string, xlm: bigint) { accounts.set(id, { xlm: xlm * 10_000_000n, euros: null, sequence: 1000n, signers: new Map([[id, 1]]), entries: 0 }); } };

  function apply(paid: FeeBumpTransaction) {
    const tx = paid.innerTransaction, hash = Buffer.from(tx.hash()).toString('hex');
    const source = accounts.get(tx.source), maxTime = Number(tx.timeBounds!.maxTime);
    if (done.has(hash) || !source || BigInt(tx.sequence) !== source.sequence + 1n || ledger.now > maxTime) return;
    if (tx.signatures.length < [...source.signers].length) return; // Every key of these accounts must sign.
    source.sequence += 1n;
    let successful = true;
    for (const op of tx.operations) {
      if (op.type === 'createAccount') { if (accounts.has(op.destination)) successful = false; else accounts.set(op.destination, { xlm: 0n, euros: null, sequence: 5000n, signers: new Map([[op.destination, 1]]), entries: -2 }); }
      if (op.type === 'changeTrust') accounts.get(op.source!)!.euros = 0n;
      if (op.type === 'setOptions') accounts.get(op.source!)!.signers.set((op.signer as unknown as { ed25519PublicKey: string }).ed25519PublicKey, 1);
      if (op.type === 'payment') {
        const field = op.asset.isNative() ? 'xlm' : 'euros', to = accounts.get(op.destination);
        source[field] = source[field]! - units(op.amount); if (to) to[field] = to[field]! + units(op.amount);
      }
      if (op.type === 'pathPaymentStrictReceive') {
        const cost = units(op.destAmount) * ledger.ask / 100n;
        if (cost > units(op.sendMax)) successful = false; else { source.xlm -= cost; accounts.get(op.destination)!.euros! += units(op.destAmount); }
      }
      if (op.type === 'pathPaymentStrictSend') {
        const brings = units(op.sendAmount) * ledger.bid / 100n;
        if (brings < units(op.destMin)) successful = false; else { source.euros! -= units(op.sendAmount); accounts.get(op.destination)!.xlm += brings; }
      }
    }
    done.set(hash, { successful, ledger: ++ledger.number });
  }

  const fetcher = (async (input: string, init?: RequestInit) => {
    const url = new URL(input), json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
    if (init?.method === 'POST') {
      if (ledger.dropSubmit) throw new TypeError('network');
      const paid = TransactionBuilder.fromXDR(new URLSearchParams(String(init.body)).get('tx')!, network.passphrase) as FeeBumpTransaction;
      ledger.submitted.push(paid.innerTransaction);
      apply(paid);
      return json({});
    }
    if (url.pathname === '/ledgers') return json({ _embedded: { records: [{ sequence: ledger.number, closed_at: new Date(ledger.now * 1000).toISOString() }] } });
    const [, kind, id] = url.pathname.split('/');
    if (kind === 'paths') {
      const amount = units(url.searchParams.get('destination_amount') ?? url.searchParams.get('source_amount')!);
      return json({ _embedded: { records: [id === 'strict-receive' ? { path: [], source_amount: amountOf(amount * ledger.ask / 100n) } : { path: [], destination_amount: amountOf(amount * ledger.bid / 100n) }] } });
    }
    if (kind === 'transactions') { const found = done.get(id); return found ? json({ hash: id, ...found }) : json({}, 404); }
    const account = accounts.get(id);
    return account ? json({ account_id: id, sequence: String(account.sequence), subentry_count: account.entries, balances: [{ asset_type: 'native', balance: amountOf(account.xlm) },
      ...(account.euros === null ? [] : [{ asset_type: 'credit_alphanum4', asset_code: network.code, asset_issuer: network.issuer, balance: amountOf(account.euros) }])] }) : json({}, 404);
  }) as typeof fetch;
  return Object.assign(ledger, { fetcher });
}
