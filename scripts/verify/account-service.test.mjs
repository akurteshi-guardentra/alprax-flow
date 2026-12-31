import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database.
const id = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [lena, arben, guarded] = [1, 2, 3].map(id);
const NETWORK = 'Test SDF Network ; September 2015';
const address = letter => 'G' + letter.repeat(55);
let db;
const as = async (user, sql, params = [], { role = 'authenticated', aal = 'aal1' } = {}) => {
  await db.exec('begin');
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(user ? { sub: user, aal } : {})]);
    await db.exec(`set local role ${role}`);
    const { rows } = await db.query(sql, params);
    await db.exec('commit');
    return rows;
  } catch (error) { await db.exec('rollback'); throw error; }
};
const value = async (user, call, params, options) => (await as(user, `select ${call} as v`, params, options))[0].v;
const notices = user => value(user, 'public.my_notices()');
let sequence = 1;
const pay = async (from, to, state = 'confirmed', owner = lena) => {
  const hash = (sequence++).toString(16).padStart(64, '0');
  await db.query(`insert into stellar_payments.attempts(owner_id,network,source,destination,hash,amount_stroops,max_fee_stroops,source_sequence,max_time)
    values ($1,$2,$3,$4,$5,100,100,1,1)`, [owner, NETWORK, from, to, hash]);
  await db.query('update stellar_payments.attempts set state=$2, ledger=5 where hash=$1', [hash, state]);
  return (await db.query('select state from stellar_payments.attempts where hash=$1', [hash])).rows[0].state;
};

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz,
      created_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb, encrypted_password text);
    create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid not null, created_at timestamptz default now(), ip inet, user_agent text);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::jsonb ->> 'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, full_name text, username text, phone_number text, country text);
    create table public.stellar_accounts(user_id uuid, public_key text, encrypted_secret text);
    create table public.favorite_recipients(user_id uuid, recipient_name text);
    insert into auth.users(id,email,encrypted_password) values ('${lena}','lena@example.invalid','hash'), ('${arben}','arben@example.invalid','hash'), ('${guarded}','guarded@example.invalid','hash');
    insert into auth.mfa_factors values ('${guarded}','verified');
    insert into public.profiles values ('${lena}','Lena Maria Huber',null,null,'AT'), ('${arben}','Arben Krasniqi',null,null,'XK');
    insert into public.stellar_accounts values ('${lena}','${address('A')}','sealed-lena'), ('${arben}','${address('B')}','sealed-arben');
    insert into public.favorite_recipients values ('${lena}','Drita'), ('${arben}','Private to Arben');`);
  for (const name of ['20261225090000_stellar_payments.sql', '20261225120000_find_person.sql', '20261226150000_usernames.sql',
    '20261227150000_messages_notices_and_account.sql', '20261227150000_messages_notices_and_account.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8')); // The last one twice: harmless.
  }
  await db.exec(await readFile(new URL('../../supabase/migrations/20261228010000_payment_senders.sql', import.meta.url), 'utf8'));
  const news = await readFile(new URL('../../supabase/migrations/20261229110000_payment_news.sql', import.meta.url), 'utf8');
  await db.exec(news); await db.exec(news); // Every deploy runs it again.
  for (const name of ['20261226170000_identity_checks.sql', '20261226210000_identity_check_problems.sql', '20261227170000_id_check_before_sending.sql',
    '20261227171000_payment_monitoring.sql', '20261227200000_euro_payments.sql', '20261230100000_bill_payments.sql', '20261230180000_terms_and_full_download.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  }
  await db.query('insert into stellar_payments.wallets values ($1,$2,$3)', [NETWORK, address('A'), lena]);
});
beforeEach(() => db.exec('delete from account_service.help_messages; delete from account_service.notices; delete from account_service.notices_off; delete from account_service.closures'));
after(() => db?.close());

test('a message is kept for its writer only, and an answer reaches them with a notice', async () => {
  assert.equal(await value(lena, 'public.send_help_message($1)', ['  Where is my money?\n']), 'sent');
  assert.equal((await as(arben, 'select * from public.my_help_messages()')).length, 0);
  await db.exec("update account_service.help_messages set answer = 'It has arrived.'");
  const [message] = await as(lena, 'select * from public.my_help_messages()');
  assert.equal(message.body, 'Where is my money?');
  assert.equal(message.answer, 'It has arrived.');
  assert.ok(message.answered_at);
  assert.deepEqual((await notices(lena)).notices.map(n => n.kind), ['answer']);
});
test('empty, too long and too many messages are refused', async () => {
  for (const text of ['', ' \n ', null, 'x'.repeat(2001)]) await assert.rejects(value(lena, 'public.send_help_message($1)', [text]), /Invalid message/);
  for (let n = 0; n < 10; n++) assert.equal(await value(lena, 'public.send_help_message($1)', ['Hello']), 'sent');
  assert.equal(await value(lena, 'public.send_help_message($1)', ['Hello']), 'too_many');
  assert.equal(await value(arben, 'public.send_help_message($1)', ['Hello']), 'sent');
});
test('a confirmed payment tells both people, with short names', async () => {
  await pay(address('A'), address('B'));
  const got = await notices(arben), sent = await notices(lena);
  assert.deepEqual([got.unread, got.notices[0].kind, got.notices[0].person], [1, 'arrived', 'Lena H.']);
  assert.deepEqual([sent.unread, sent.notices[0].kind, sent.notices[0].person], [1, 'delivered', 'Arben K.']);
});
test('only the receiver learns who sent a payment, once it is confirmed', async () => {
  const senders = (user, options) => as(user, 'select * from public.my_payment_senders()', [], options);
  await db.query('insert into stellar_payments.wallets values ($1,$2,$3)', [NETWORK, address('B'), arben]);
  try {
    const before = (await senders(arben)).length;
    await pay(address('A'), address('B'), 'failed'); await pay(address('A'), address('B'), 'expired');
    assert.equal((await senders(arben)).length, before);
    await pay(address('A'), address('B'));
    const got = await senders(arben);
    assert.equal(got.length, before + 1);
    assert.deepEqual(got[0], { hash: (sequence - 1).toString(16).padStart(64, '0'), person: 'Lena H.' });
    assert.deepEqual(await senders(lena), []); assert.deepEqual(await senders(guarded, { aal: 'aal2' }), []);
    await assert.rejects(senders(guarded), /Not signed in/);
    await assert.rejects(senders(null), /Not signed in/);
    await assert.rejects(senders(null, { role: 'anon' }), /permission denied/);
    await db.query('update public.profiles set full_name = null where id = $1', [lena]);
    assert.deepEqual(await senders(arben), []);
  } finally {
    await db.query("update public.profiles set full_name = 'Lena Maria Huber' where id = $1", [lena]);
    await db.query('delete from stellar_payments.wallets where owner_id = $1', [arben]);
  }
});
test('the payment fingerprint changes when a payment of yours finishes, and only then', async () => {
  const news = async user => (await notices(user)).payments;
  await db.query('insert into stellar_payments.wallets values ($1,$2,$3)', [NETWORK, address('B'), arben]);
  try {
    let sender = await news(lena), receiver = await news(arben);
    assert.deepEqual([await news(lena), await news(arben)], [sender, receiver]);
    const step = async (what, senderSees, receiverSees) => {
      await what();
      const now = [await news(lena), await news(arben)];
      assert.deepEqual([now[0] !== sender, now[1] !== receiver], [senderSees, receiverSees]);
      [sender, receiver] = now;
    };
    const open = hash => db.query(`insert into stellar_payments.attempts(owner_id,network,source,destination,hash,amount_stroops,max_fee_stroops,source_sequence,max_time)
      values ($1,$2,$3,$4,$5,100,100,1,1)`, [lena, NETWORK, address('A'), address('B'), hash]);
    const slow = 'f'.repeat(64);
    await step(() => open(slow), false, false);
    await step(() => db.query("update stellar_payments.attempts set state='confirmed', ledger=5 where hash=$1", [slow]), true, true);
    await step(() => pay(address('A'), address('B'), 'failed'), true, false);
    await step(() => as(arben, "select public.switch_notice('arrived', false)"), false, false);
    for (let n = 0; n < 25; n++) await step(() => pay(address('A'), address('B')), true, true);
    await step(() => pay(address('C'), address('D'), 'confirmed', guarded), false, false);
  } finally { await db.query('delete from stellar_payments.wallets where owner_id = $1', [arben]); }
});
test('failed and expired payments tell nobody', async () => {
  await pay(address('A'), address('B'), 'failed'); await pay(address('A'), address('B'), 'expired');
  assert.equal((await notices(arben)).unread + (await notices(lena)).unread, 0);
});
test('an address two people claim tells neither of them', async () => {
  await db.query('insert into public.stellar_accounts values ($1,$2,null)', [guarded, address('B')]);
  await pay(address('A'), address('B'));
  await db.query('delete from public.stellar_accounts where user_id=$1', [guarded]);
  assert.equal((await notices(arben)).unread, 0);
  assert.equal((await notices(guarded).catch(error => error.message)), 'Not signed in');
  assert.equal((await db.query("select count(*)::int c from account_service.notices where owner=$1", [guarded])).rows[0].c, 0);
});
test('a claim on somebody\'s proven address changes nothing', async () => {
  await db.query('insert into public.stellar_accounts values ($1,$2,null)', [arben, address('A')]);
  await db.query('insert into stellar_payments.wallets values ($1,$2,$3)', [NETWORK, address('C'), guarded]);
  await pay(address('C'), address('A'), 'confirmed', guarded);
  await db.query('delete from public.stellar_accounts where user_id=$1 and public_key=$2', [arben, address('A')]);
  assert.deepEqual([(await notices(lena)).unread, (await notices(arben)).unread], [1, 0]);
});
test('a problem with a notice never stops a payment or a sign-in', async () => {
  await db.exec('alter table account_service.notices rename to away');
  try {
    assert.equal(await pay(address('A'), address('B')), 'confirmed');
    await db.query('insert into auth.sessions(user_id) values ($1)', [lena]);
  } finally { await db.exec('alter table account_service.away rename to notices'); }
  assert.equal((await db.query('select count(*)::int c from auth.sessions')).rows[0].c, 1);
});
test('a sign-in leaves a notice that cannot be switched off', async () => {
  await assert.rejects(as(lena, "select public.switch_notice('sign_in', false)"), /Invalid notice/);
  await db.query('insert into auth.sessions(user_id) values ($1)', [lena]);
  assert.equal((await notices(lena)).notices[0].kind, 'sign_in');
});
test('switching a notice off and on, for this person only', async () => {
  await as(arben, "select public.switch_notice('arrived', false)"); await as(arben, "select public.switch_notice('arrived', false)");
  await pay(address('A'), address('B'));
  assert.deepEqual([(await notices(arben)).unread, (await notices(arben)).off, (await notices(lena)).unread], [0, ['arrived'], 1]);
  await as(arben, "select public.switch_notice('arrived', true)");
  await pay(address('A'), address('B'));
  assert.equal((await notices(arben)).unread, 1);
});
test('reading marks only your own notices, up to the newest one seen', async () => {
  await pay(address('A'), address('B'));
  const seen = (await notices(arben)).notices[0].at;
  await pay(address('A'), address('B'));
  await as(arben, 'select public.read_my_notices($1)', [seen]);
  assert.deepEqual([(await notices(arben)).unread, (await notices(lena)).unread], [1, 2]);
});
test('the data file holds your own records and no secrets', async () => {
  await value(lena, 'public.send_help_message($1)', ['Hello']);
  const data = await value(lena, 'public.my_data()'), text = JSON.stringify(data);
  assert.equal(data.account.email, 'lena@example.invalid');
  assert.equal(data.profile.full_name, 'Lena Maria Huber');
  assert.equal(data.favorite_recipients[0].recipient_name, 'Drita');
  assert.equal(data.messages[0].body, 'Hello');
  assert.ok(data.payments.length > 0);
  assert.doesNotMatch(text, /sealed|hash"?:"hash|encrypted|Private to Arben|arben@/);
});
test('the data file has open sign-ins, ID checks and agreed terms, only your own, and no word of an alert', async () => {
  await db.query("insert into auth.sessions(user_id,ip,user_agent) values ($1,'192.0.2.7','Phone of Lena'), ($2,'192.0.2.8','Phone of Arben')", [lena, arben]);
  await db.query("insert into identity_checks.sessions(session_id,owner,environment,state) values ($1,$2,'sandbox','declined'), ($3,$4,'sandbox','approved')", [id(7), lena, id(8), arben]);
  await db.query("insert into identity_checks.problems values ($1,'face')", [id(7)]);
  await value(lena, "public.agree_to_terms('2026-12-30')");
  const data = await value(lena, 'public.my_data()');
  assert.deepEqual(data.sign_ins.map(s => [s.internet_address, s.device]).filter(([ip]) => ip), [['192.0.2.7', 'Phone of Lena']]);
  assert.deepEqual(data.id_checks.map(c => [c.state, c.problems]), [['declined', ['face']]]);
  assert.deepEqual(data.terms.map(g => g.version), ['2026-12-30']);
  assert.doesNotMatch(JSON.stringify(data), new RegExp(`Arben's|192.0.2.8|${id(7)}|alert`));
});
test('agreeing to the terms is kept once per version, for the person who did it', async () => {
  const mine = async user => (await as(user, 'select v from public.my_agreed_terms() v')).map(row => row.v);
  await value(arben, "public.agree_to_terms('2026-12-30')"); await value(arben, "public.agree_to_terms('2026-12-30')");
  assert.deepEqual(await mine(arben), ['2026-12-30']);
  assert.deepEqual(await mine(guarded).catch(error => error.message), 'Not signed in');
  for (const version of [null, '', 'latest', '9999-01-01']) await assert.rejects(value(arben, 'public.agree_to_terms($1)', [version]), /Invalid version/);
});
test('closing an account is asked once, can be taken back, and not once it is done', async () => {
  assert.equal(await value(lena, 'public.my_account_closing()'), null);
  const asked = await value(lena, 'public.close_my_account(true)');
  assert.ok(asked);
  assert.deepEqual(await value(lena, 'public.close_my_account(true)'), asked);
  assert.equal(await value(arben, 'public.my_account_closing()'), null);
  assert.equal(await value(lena, 'public.close_my_account(false)'), null);
  await value(lena, 'public.close_my_account(true)');
  await db.exec('update account_service.closures set done_at = now()');
  assert.ok(await value(lena, 'public.close_my_account(false)'));
});
test('strangers, a missing sign-in code and direct table access are refused', async () => {
  const calls = ["public.send_help_message('x')", 'public.my_notices()', 'public.read_my_notices(now())', "public.switch_notice('arrived',true)",
    'public.my_data()', 'public.my_account_closing()', 'public.close_my_account(true)', '(select count(*) from public.my_help_messages())',
    "public.agree_to_terms('2026-12-30')", '(select count(*) from public.my_agreed_terms())'];
  for (const call of calls) {
    await assert.rejects(as(null, `select ${call}`, [], { role: 'anon' }), /permission denied/);
    await assert.rejects(as(null, `select ${call}`), /Not signed in/);
    await assert.rejects(as(guarded, `select ${call}`), /Not signed in/);
    await as(guarded, `select ${call}`, [], { aal: 'aal2' });
  }
  await assert.rejects(as(lena, 'select account_service.payment_news($1)', [arben]), /permission denied/);
  for (const table of ['help_messages', 'notices', 'notices_off', 'closures', 'agreements']) {
    for (const role of ['anon', 'authenticated', 'service_role']) await assert.rejects(as(lena, `select * from account_service.${table}`, [], { role }), /permission denied/);
  }
  await assert.rejects(as(lena, `select account_service.short_name('${arben}')`), /permission denied/);
});
