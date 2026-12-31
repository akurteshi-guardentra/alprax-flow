import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@stellar/stellar-sdk';
import { createPaymentTransport } from '@/services/stellar/payment-transport';
import { createDurableReviewedPayment } from '@/services/stellar/durable-reviewed-payment';
import { createStellarPaymentsServer } from '@/services/stellar/payments-server';
import { proveWalletOwnership } from '@/services/stellar/ownership-client';
import { createEuroClient } from '@/services/stellar/euro-client';
import { settleSavedPayment } from '@/services/stellar/saved-payment';

// The real browser code, Edge Function routes and database migration, joined in
// one process. Only sign-in, wallet decryption and (offline) the ledger are fake.
const base = 'https://project.example/functions/v1/stellar-payments';
const origin = 'https://dev.example';
const domains = { homeDomain: 'alprax-testnet', webAuthDomain: 'project.example' };

function mutex() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  };
}

export async function createPaymentHarness(ledgerFetch: typeof fetch, treasury = Keypair.random()) {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  await db.exec(`create schema auth; grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz);
    alter table auth.users add created_at timestamptz, add last_sign_in_at timestamptz, add raw_user_meta_data jsonb;
    create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid not null);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table public.profiles(id uuid primary key, full_name text, country text);
    create table public.stellar_accounts(user_id uuid, public_key text);`);
  // Supabase's scheduler and its way to call a server, kept as notes. And a part of the security watch.
  await db.exec(`create schema net; create schema cron; create schema security_watch;
    create table net.sent(url text, body jsonb);
    create function net.http_post(url text, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.sent values (url, body); select 1::bigint $$;
    create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$;
    create table security_watch.limits(kind text, message text, within interval, at_least int);`);
  for (const name of ['20261225090000_stellar_payments', '20261225120000_find_person', '20261226150000_usernames', '20261226170000_identity_checks',
    '20261226210000_identity_check_problems', '20261227170000_id_check_before_sending', '20261227171000_payment_monitoring', '20261227200000_euro_payments',
    '20261227150000_messages_notices_and_account', '20261228010000_payment_senders', '20261228020000_opening_helpers', '20261229110000_payment_news', '20261230100000_bill_payments', '20261230170000_finish_bills', '20261231080000_testers_without_id_check'])
    await db.exec(await readFile(`supabase/migrations/${name}.sql`, 'utf8'));
  await db.exec(`update bills.countries set open = true where code = 'XK'`); // As on the dev site.
  await db.exec(`alter table identity_checks.test_accounts drop constraint test_accounts_owner_fkey`); // Its owners need no sign-in here.
  const exclusive = mutex();
  // Answers like Supabase's rpc(): JSON rows, or the bare value of a scalar function.
  const rpc = (name: string, args: Record<string, unknown>) => exclusive(async () => {
    const keys = Object.keys(args);
    await db.exec('set role service_role');
    try {
      const { rows } = await db.query<Record<string, unknown>>(
        `select * from public.stellar_${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')})`,
        keys.map(key => args[key]));
      const json = JSON.parse(JSON.stringify(rows)) as Record<string, unknown>[];
      const values = json.map(row => (Object.keys(row).join() === `stellar_${name}` ? row[`stellar_${name}`] : row));
      return { data: name === 'consume_wallet_challenge' ? values[0] : values, error: null };
    } catch (error) {
      return { data: null, error: { code: (error as { code?: string }).code, details: (error as { detail?: string }).detail } };
    } finally { await db.exec('reset role'); }
  });
  const authKey = Keypair.random();
  const factors: { status: string }[] = []; // Authenticator apps of every account.
  const server = createStellarPaymentsServer({ rpc, authSecret: authKey.secret(), treasurySecret: treasury.secret(), ...domains, allowedOrigins: [origin],
    fetcher: ledgerFetch,
    auth: { auth: { getUser: async (token: string) => ({ data: { user: { id: token.replace('token-', '').split('.')[0], factors } }, error: null }) } } });

  /** One signed-in browser with its own storage. Tabs share a browser. */
  const createBrowser = (ownerId: string, signer: Keypair) => {
    const records = new Map<string, string>();
    const locked = mutex();
    const token = `token-${ownerId}`;
    const session = { user: { id: ownerId }, access_token: token, refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600 };
    const source = signer.publicKey();
    const query = { select: () => query, eq: () => query,
      single: async () => ({ data: { user_id: ownerId, public_key: source, encrypted_secret: 'encrypted' }, error: null }) };
    const network = { loseReply: null as string | null, /** Requests to this route wait here instead of arriving. */ hold: null as string | null, held: [] as (() => Promise<Response>)[] };
    const fetcher = (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set('Origin', origin);
      const send = () => server(new Request(url, { method: init.method, body: init.body, headers }));
      if (network.hold && url.endsWith(network.hold)) { network.held.push(send); throw new TypeError('Failed to fetch'); }
      const response = await send();
      if (network.loseReply && url.endsWith(network.loseReply)) throw new TypeError('Failed to fetch');
      return response;
    }) as typeof fetch;
    const wallet = {
      client: { from: () => query, auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        getSession: async () => ({ data: { session }, error: null }),
        getUser: async () => ({ data: { user: { id: ownerId } }, error: null }),
      } },
      decrypt: async () => signer.secret(),
      storage: { getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => { records.set(key, value); },
        removeItem: (key: string) => { records.delete(key); } },
      locks: { request: (_: string, __: unknown, run: () => Promise<unknown>) => locked(run) },
      assertSelectedAccount() {},
    } as unknown as Parameters<typeof createDurableReviewedPayment>[1]['wallet'];
    const transport = createPaymentTransport({ reserveUrl: `${base}/reserve`, recoverUrl: `${base}/recover` }, fetcher);
    const signal = new AbortController().signal;
    const euroFetch = (async (url: string, init: RequestInit) => (url.startsWith(base) ? fetcher(url, init) : ledgerFetch(url, init))) as typeof fetch;
    return {
      /** What the app itself calls for test euros. */
      euros: (wait?: (ms: number) => Promise<void>) => createEuroClient({ ...wallet, base, issuer: treasury.publicKey(), fetcher: euroFetch, wait }),
      network, records, source,
      prove: () => proveWalletOwnership(ownerId, source, { challengeUrl: `${base}/ownership/challenge`,
        completeUrl: `${base}/ownership/complete`, serverKey: authKey.publicKey(), ...domains }, wallet, signal, fetcher),
      pay: (destination: string, amount: string, wait?: (ms: number) => Promise<void>) => createDurableReviewedPayment(
        { ownerId, source, destination, amount, maxFeeStroops: '10000' },
        { wallet, transport, signal, assertCurrentReview() {}, wait }).confirm(),
      check: () => settleSavedPayment(ownerId, source, { ...wallet, transport }, signal),
    };
  };
  /** Lets an owner send, as if the ID check had passed. */
  const allow = (ownerId: string) => db.query('insert into identity_checks.test_accounts values ($1) on conflict do nothing', [ownerId]);
  /** Calls a function as a signed-in person. */
  const as = (ownerId: string, sql: string, args: unknown[] = [], aal = 'aal2') => exclusive(async () => {
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: ownerId, aal })]);
    await db.exec('set role authenticated');
    try { return Object.values((await db.query<Record<string, unknown>>(`select ${sql}`, args)).rows[0])[0]; } finally { await db.exec('reset role'); }
  });
  return { db, rpc, allow, as, server, factors, origin, base, createBrowser, close: () => db.close() };
}
