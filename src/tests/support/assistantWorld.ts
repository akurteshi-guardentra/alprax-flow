import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { AssistantDatabase } from '../../../supabase/functions/mcp/database';
import { createAssistantHandler } from '../../../supabase/functions/mcp/handler';

/** The real database part and the real server, joined in one process. Only sign-in and the ledger are fake. */
export const supabaseUrl = 'https://project.example';
export const site = 'https://dev.example';
export const server = `${supabaseUrl}/functions/v1/mcp`;
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
export const [lena, arben, guarded] = [1, 2, 3].map(id);
const NETWORK = 'Test SDF Network ; September 2015';
export const wallet = (letter: string) => 'G' + letter.repeat(55);
const MIGRATIONS = ['20261225090000_stellar_payments', '20261225120000_find_person', '20261226150000_usernames', '20261226170000_identity_checks',
  '20261226210000_identity_check_problems', '20261227170000_id_check_before_sending', '20261227171000_payment_monitoring', '20261227200000_euro_payments',
  '20261227150000_messages_notices_and_account', '20261228010000_payment_senders', '20261230100000_bill_payments', '20261230200000_assistants'];

export async function createAssistantWorld() {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth; grant usage on schema auth, public to anon, authenticated, service_role;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz,
      created_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb, encrypted_password text, banned_until timestamptz);
    create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid not null);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table public.profiles(id uuid primary key, full_name text, country text, phone_number text);
    create table public.stellar_accounts(user_id uuid, public_key text, encrypted_secret text, is_primary boolean, created_at timestamptz default now());
    create table public.favorite_recipients(user_id uuid, recipient_name text, country text, recipient_email text, recipient_phone text, stellar_address text,
      last_sent_at timestamptz, created_at timestamptz default now());
    insert into auth.users(id, email, encrypted_password) values ('${lena}','lena@example.invalid','old'), ('${arben}','arben@example.invalid','old'), ('${guarded}','guarded@example.invalid','old');
    insert into auth.mfa_factors values ('${guarded}','verified');
    insert into public.profiles values ('${lena}','Lena Huber','AT','+430000'), ('${arben}','Arben Krasniqi','XK','+383000'), ('${guarded}','Gina Guard','AT',null);
    insert into public.stellar_accounts values ('${lena}','${wallet('A')}','sealed-lena',true), ('${arben}','${wallet('B')}','sealed-arben',true);
    insert into public.favorite_recipients values ('${lena}','Drita','XK','drita@example.invalid','+383111','${wallet('C')}'), ('${arben}','Only for Arben','AL','secret@example.invalid',null,null);`);
  for (const name of MIGRATIONS) await db.exec(await readFile(`supabase/migrations/${name}.sql`, 'utf8'));
  await db.query('insert into stellar_payments.wallets values ($1,$2,$3), ($1,$4,$5)', [NETWORK, wallet('A'), lena, wallet('B'), arben]);

  let tail: Promise<unknown> = Promise.resolve(); // One connection, so one question at a time.
  const as = <T>(role: string, claims: object, sql: string, params: unknown[] = []): Promise<T> => {
    const run = async () => {
      await db.exec('begin');
      try {
        await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
        await db.exec(`set local role ${role}`);
        const { rows } = await db.query<{ v: T }>(sql, params);
        await db.exec('commit');
        return rows[0]?.v;
      } catch (error) { await db.exec('rollback'); throw error; }
    };
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  };
  const person = <T = unknown>(user: string, call: string, params: unknown[] = [], aal = 'aal1') => as<T>('authenticated', { sub: user, aal }, `select public.${call} as v`, params);
  const backend = <T>(call: string, params: unknown[]) => as<T>('service_role', {}, `select public.${call} as v`, params);
  const database: AssistantDatabase = {
    swapCode: (...values) => backend('assistant_swap_code($1,$2,$3,$4)', values),
    renew: (...values) => backend('assistant_renew($1,$2)', values),
    check: key => backend('assistant_check($1)', [key]),
    read: (key, what, limit) => backend('assistant_read($1,$2,$3)', [key, what, limit ?? null]),
  };
  let sequence = 1;
  const pay = async (owner: string, from: string, to: string, euros: number, state = 'confirmed') => {
    const hash = (sequence++).toString(16).padStart(64, '0');
    await db.query(`insert into stellar_payments.attempts(owner_id,network,source,destination,hash,asset,amount_stroops,max_fee_stroops,source_sequence,max_time)
      values ($1,$2,$3,$4,$5,$6,$7,100,1,1)`, [owner, NETWORK, from, to, hash, `EUR:${wallet('T')}`, Math.round(euros * 1e7)]);
    if (state !== 'reserved') await db.query('update stellar_payments.attempts set state=$2, ledger=5 where hash=$1', [hash, state]);
    return hash;
  };
  const handler = createAssistantHandler({ supabaseUrl, site, database, balance: async address => address === wallet('A') ? '12.50' : null });
  return { db, as, person, backend, database, pay, handler, open: (on: boolean) => db.query('update assistants.settings set open = $1', [on]) };
}
