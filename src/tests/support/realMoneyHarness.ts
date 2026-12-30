import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@stellar/stellar-sdk';
import type { Network } from '@/services/real-money/network';
import { createRealMoneyServer } from '@/services/real-money/server';
import { createRealMoneyClient } from '@/services/real-money/client';

export const [ana, ben, stranger] = [1, 2, 3].map(n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const base = 'https://project.example/functions/v1/real-money-test', origin = 'https://dev.example';

/** The real browser code, server and database rules in one process. Only sign-in is fake, and the ledger if given. */
export async function createRealMoneyHarness({ network, ledgerFetch, treasury = Keypair.random(), nowSeconds, wait }: {
  network: Network; ledgerFetch: typeof fetch; treasury?: Keypair; nowSeconds?: () => number; wait?: (ms: number) => Promise<void> }) {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values ('${ana}'), ('${ben}'), ('${stranger}');`);
  await db.exec(await readFile('supabase/real-money-test/schema.sql', 'utf8'));
  let tail: Promise<unknown> = Promise.resolve();
  const rpc = (name: string, args: Record<string, unknown>) => {
    const run = async () => {
      const keys = Object.keys(args);
      await db.exec('set role service_role');
      try {
        const { rows } = await db.query<{ answer: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) answer`, keys.map(key => args[key]));
        return { data: rows[0].answer, error: null };
      } catch (error) {
        const { code, detail, message } = error as { code?: string; detail?: string; message?: string };
        return { data: null, error: { code, details: detail, message } };
      } finally { await db.exec('reset role'); }
    };
    const result = tail.then(run);
    tail = result;
    return result;
  };
  const factors: { status: string }[] = [];
  const server = createRealMoneyServer({ network, rpc, treasurySecret: treasury.secret(), walletSecret: 'w'.repeat(44), allowedOrigins: [origin], fetcher: ledgerFetch, nowSeconds, wait,
    auth: { auth: { getUser: async (token: string) => ({ data: { user: { id: token.replace('token-', ''), factors } }, error: null }) } } });
  const post = async (owner: string, path: string, body: object = {}, headers: Record<string, string> = {}) => server(new Request(base + path,
    { method: 'POST', body: JSON.stringify(body), headers: { Origin: origin, Authorization: `Bearer token-${owner}`, ...headers } }));

  const browser = (owner: string) => {
    const records = new Map<string, string>();
    const session = { user: { id: owner }, access_token: `token-${owner}`, refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600 };
    const line = { loseReply: '', drop: '', /** Changes an answer on its way. */ tamper: null as null | ((path: string, body: Record<string, unknown>) => void) };
    const app = createRealMoneyClient({ base, treasury: treasury.publicKey(), network,
      client: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session }, error: null }),
        getUser: async () => ({ data: { user: { id: owner } }, error: null }) } } as never,
      storage: { getItem: key => records.get(key) ?? null, setItem: (key, value) => { records.set(key, value); }, removeItem: key => { records.delete(key); } },
      locks: { request: (_: string, __: unknown, run: () => Promise<unknown>) => run() } as never,
      fetcher: (async (url: string, init: RequestInit) => {
        const path = url.slice(base.length);
        if (line.drop === path) throw new TypeError('network');
        const response = await post(owner, path, JSON.parse(String(init.body)));
        if (line.loseReply === path) throw new TypeError('network');
        if (!line.tamper || response.status !== 200) return response;
        const body = await response.json(); line.tamper(path, body);
        return new Response(JSON.stringify(body));
      }) as typeof fetch });
    return { app, records, line };
  };
  /** What the owner's yes will do: open the test and name the two accounts. */
  const switchOn = () => db.exec(`update real_money_test.settings set open = true; insert into real_money_test.people (slot, owner) values (1, '${ana}'), (2, '${ben}');`);
  return { db, rpc, post, browser, switchOn, treasury, factors, close: () => db.close() };
}
