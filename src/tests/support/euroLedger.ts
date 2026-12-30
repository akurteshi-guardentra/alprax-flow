import { FeeBumpTransaction, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { fromUnits, hex, toUnits } from '@/services/stellar/euro';

type FakeAccount = { sequence: bigint; lines: Map<string, { balance: bigint; authorized: boolean }>; signers: Map<string, number>; medium: number; flags: number };
type Mode = 'ok' | 'lose-reply' | 'never-arrives';

/** Just enough of the Stellar test network for euro accounts and payments. */
export function createEuroLedger() {
  const accounts = new Map<string, FakeAccount>();
  const applied = new Map<string, { envelope: string; successful: boolean; ledger: number }>();
  const control = { submit: 'ok' as Mode, /** Runs just before a transaction arrives. */ before: null as (() => void) | null, ledger: 100, clock: () => Date.now() };
  const add = (id: string) => accounts.set(id, { sequence: 13835058055282163n, lines: new Map(), signers: new Map([[id, 1]]), medium: 0, flags: 0 });
  const signedBy = (id: string, tx: Transaction | FeeBumpTransaction) =>
    tx.signatures.some(s => Keypair.fromPublicKey(id).verify(tx.hash(), s.signature));

  function apply(envelope: string): boolean {
    const outer = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
    if (outer instanceof FeeBumpTransaction && !signedBy(outer.feeSource, outer)) return false;
    const tx = outer instanceof FeeBumpTransaction ? outer.innerTransaction : outer;
    const hash = hex(tx.hash()), source = accounts.get(tx.source);
    if (applied.has(hash)) return applied.get(hash)!.successful;
    if (!source || BigInt(tx.sequence) !== source.sequence + 1n || Number(tx.timeBounds!.maxTime) * 1000 < control.clock()) return false;
    const weight = [...source.signers].reduce((sum, [key, value]) => sum + (signedBy(key, tx) ? value : 0), 0);
    if (weight < Math.max(1, source.medium)) return false;
    source.sequence++;
    // An account can be created only once, and then nothing in the transaction happens.
    if (tx.operations.some(op => op.type === 'createAccount' && accounts.has(op.destination))) {
      applied.set(hash, { envelope, successful: false, ledger: ++control.ledger });
      return false;
    }
    let successful = true;
    for (const op of tx.operations) {
      const id = op.source ?? tx.source;
      if (op.type === 'createAccount') add(op.destination);
      const account = accounts.get(id)!;
      if (id !== tx.source && !signedBy(id, tx)) throw new Error('Missing signature');
      if (op.type === 'changeTrust') {
        const { issuer } = op.line as { issuer: string };
        if (!account.lines.has(issuer)) account.lines.set(issuer, { balance: 0n, authorized: false });
      }
      if (op.type === 'setTrustLineFlags') accounts.get(op.trustor)!.lines.get(id)!.authorized = op.flags.authorized === true;
      if (op.type === 'setOptions') {
        if (op.signer && 'ed25519PublicKey' in op.signer) account.signers.set(String(op.signer.ed25519PublicKey), Number(op.signer.weight));
        if (op.medThreshold !== undefined) account.medium = op.medThreshold;
        if (op.setFlags !== undefined) account.flags |= op.setFlags;
      }
      if (op.type === 'payment') {
        const issuer = op.asset.issuer, amount = toUnits(op.amount);
        const from = account.lines.get(issuer), to = accounts.get(op.destination)?.lines.get(issuer);
        // Euros paid to their issuer are gone.
        const back = op.destination === issuer;
        if ((!back && !to?.authorized) || (id !== issuer && (!from?.authorized || from.balance < amount))) { successful = false; continue; }
        if (id !== issuer) from!.balance -= amount;
        if (!back) to!.balance += amount;
      }
    }
    applied.set(hash, { envelope, successful, ledger: ++control.ledger });
    return successful;
  }

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetcher = (async (input: string, init?: RequestInit) => {
    const url = new URL(input), [, kind, id] = url.pathname.split('/');
    if (url.host === 'friendbot.stellar.org') { add(url.searchParams.get('addr')!); return json({}); }
    if (kind === 'ledgers') return json({ _embedded: { records: [{ sequence: control.ledger, closed_at: new Date(control.clock()).toISOString() }] } });
    if (kind === 'accounts') {
      const account = accounts.get(id);
      return account ? json({ account_id: id, sequence: String(account.sequence),
        flags: { auth_required: (account.flags & 1) === 1, auth_revocable: (account.flags & 2) === 2 },
        thresholds: { low_threshold: 1, med_threshold: account.medium, high_threshold: account.medium },
        signers: [...account.signers].map(([key, weight]) => ({ key, weight, type: 'ed25519_public_key' })),
        balances: [...account.lines].map(([asset_issuer, line]) => ({ asset_code: 'EUR', asset_issuer, balance: fromUnits(line.balance), is_authorized: line.authorized })) }) : json({}, 404);
    }
    if (kind === 'transactions' && init?.method === 'POST') {
      if (control.submit === 'never-arrives') throw new TypeError('network');
      control.before?.();
      const successful = apply(new URLSearchParams(init.body as string).get('tx')!);
      if (control.submit === 'lose-reply') throw new TypeError('network');
      return json({ successful }, successful ? 200 : 400);
    }
    const tx = applied.get(id);
    return tx ? json({ hash: id, ledger: tx.ledger, successful: tx.successful, envelope_xdr: tx.envelope }) : json({}, 404);
  }) as typeof fetch;
  const euros = (id: string) => [...accounts.get(id)?.lines.values() ?? []].map(line => fromUnits(line.balance)).join();
  return { fetcher, control, accounts, applied, apply, euros };
}
