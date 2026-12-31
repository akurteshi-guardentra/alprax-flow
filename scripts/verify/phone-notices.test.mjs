import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import * as shared from '../../supabase/functions/_shared/phone-notices.ts';

// The real migrations and the real function. The phones, the push services and Supabase's own parts are stand-ins.
const id = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [lena, arben, guarded, lenaPhone, lenaLaptop, arbenPhone, guardedPhone] = [1, 2, 3, 4, 5, 6, 7].map(id);
const read = name => readFile(new URL(`../../supabase/${name}`, import.meta.url), 'utf8');
const b64 = value => Buffer.from(value, 'base64url');

// A browser, which can read what is sent to it.
const browser = name => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }), raw = Buffer.concat([Buffer.of(4), b64(x), b64(y)]), secret = Buffer.alloc(16, name);
  return {
    address: `https://fcm.googleapis.com/fcm/send/${name}`, key: raw.toString('base64url'), secret: secret.toString('base64url'),
    open: body => {
      const data = Buffer.from(body), salt = data.subarray(0, 16), length = data[20], sender = data.subarray(21, 21 + length), sealed = data.subarray(21 + length);
      const senderKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: sender.subarray(1, 33).toString('base64url'), y: sender.subarray(33).toString('base64url') } });
      const ikm = Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey: senderKey }), secret, Buffer.concat([Buffer.from('WebPush: info\0'), raw, sender]), 32));
      const cipher = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)));
      cipher.setAuthTag(sealed.subarray(-16));
      const text = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
      assert.equal(text.at(-1), 2);
      return JSON.parse(text.subarray(0, -1));
    },
  };
};
const phone = browser('phone'), laptop = browser('laptop'), other = browser('other');
const ours = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const { x, y, d } = ours.privateKey.export({ format: 'jwk' });
const firebaseKeys = generateKeyPairSync('rsa', { modulusLength: 2048 }), appleKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = key => key.export({ type: 'pkcs8', format: 'pem' });
/** Checks a signed token the way the push service does, and gives what it says. */
const claims = (token, key, algorithm) => {
  const [head, body, signature] = token.split('.');
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), algorithm === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, b64(signature)));
  assert.equal(JSON.parse(b64(head)).alg, algorithm);
  return { ...JSON.parse(b64(head)), ...JSON.parse(b64(body)) };
};

let db, handler, env, sent, answers;
const admin = { rpc: (name, values) => db.transaction(async tx => {
  await tx.exec('set local role service_role');
  const { rows } = await tx.query(`select public.${name}(${Object.keys(values).map((key, i) => `${key} => $${i + 1}`)}) as answer`, Object.values(values));
  return { data: rows[0].answer, error: null };
}).catch(error => ({ data: null, error })) };
const post = async (path, body) => {
  const response = await handler(new Request(`https://project.example/phone-notices/${path}`, { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, ...await response.json() };
};
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const as = (user, session, sql, params = [], { role = 'authenticated', aal = 'aal1' } = {}) => db.transaction(async tx => {
  await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(user ? { sub: user, session_id: session, aal } : {})]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, params)).rows;
});
const turnOn = async (user, session, { address, key = null, secret = null }, { channel = 'web', language = 'en', known = false, ...options } = {}) =>
  (await as(user, session, 'select public.set_phone_notices($1,$2,$3,$4,$5,$6) as v', [channel, address, key, secret, language, known], options))[0].v;
const notice = async (owner, kind = 'arrived') => (await rows("insert into account_service.notices(owner,kind,person) values ($1,$2,'Lena H.') returning id", [owner, kind]))[0].id;
const olderPhones = () => db.exec("update phone_notices.devices set since = now() - interval '11 minutes'");
/** What the database's calls do once they reach the function. */
const deliver = async () => { const calls = await rows('delete from net.sent returning url, body'); return Promise.all(calls.map(call => post('send', call.body))); };

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema net; create schema cron;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb);
    create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, created_at timestamptz default now(), ip inet, user_agent text);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::jsonb ->> 'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, full_name text, username text, phone_number text, country text);
    create table public.stellar_accounts(user_id uuid, public_key text, encrypted_secret text);
    create table net.sent(url text, body jsonb);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
      returns bigint language sql as $$ insert into net.sent values (url, body); select 1::bigint $$;
    create table cron.job(jobname text primary key, schedule text, command text);
    create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job values (a, b, c); select 1::bigint $$;
    insert into auth.users(id) values ('${lena}'), ('${arben}'), ('${guarded}');
    insert into auth.mfa_factors values ('${guarded}','verified');`);
  for (const name of ['20261225090000_stellar_payments', '20261225120000_find_person', '20261226150000_usernames', '20261226170000_identity_checks',
    '20261226210000_identity_check_problems', '20261227170000_id_check_before_sending', '20261227171000_payment_monitoring', '20261227200000_euro_payments',
    '20261227150000_messages_notices_and_account', '20261230100000_bill_payments', '20261230180000_terms_and_full_download', '20261230210000_phone_notices'])
    await db.exec(await read(`migrations/${name}.sql`));
  const code = ts.transpileModule((await read('functions/phone-notices/index.ts')).replace(/^import .*$/gm, ''), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const given = { ...shared, tell: (...all) => shared.tell(...all, service), corsHeaders: {}, createClient: () => admin, Deno: { env: { get: name => env[name] }, serve: run => { handler = run; } } };
  new Function(...Object.keys(given), code)(...Object.values(given));
});
const service = async (url, options) => {
  sent.push({ url: String(url), headers: options.headers, body: options.body });
  const answer = answers[String(url)] ?? 201;
  if (answer instanceof Error) throw answer;
  return typeof answer === 'number' ? new Response(null, { status: answer }) : Response.json(answer.body, { status: answer.status ?? 200 });
};
beforeEach(async () => {
  sent = []; answers = {};
  env = { PUSH_WEB_KEY: `${x}.${y}.${d}`, ALPRAX_ALLOWED_ORIGINS: 'https://site.example,https://localhost', SUPABASE_URL: 'https://project.example', SUPABASE_SERVICE_ROLE_KEY: 'service' };
  await db.exec(`delete from phone_notices.server; delete from auth.sessions; delete from account_service.notices;
    insert into auth.sessions values ('${lenaPhone}','${lena}'), ('${lenaLaptop}','${lena}'), ('${arbenPhone}','${arben}'), ('${guardedPhone}','${guarded}');
    delete from account_service.notices; delete from net.sent;
    insert into phone_notices.server(url) values ('https://project.example/functions/v1/phone-notices');`);
});
after(() => db?.close());

test('the encryption gives the result printed in the standard', async () => {
  // RFC 8291, section 5 and appendix A.
  const raw = b64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') };
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await crypto.subtle.importKey('jwk', jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, true, ['deriveBits']) };
  const sealed = await shared.encryptForBrowser(new TextEncoder().encode('When I grow up, I want to be a watermelon'),
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', { pair, salt: b64('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(Buffer.from(sealed).toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('money that arrives reaches every browser of the receiver, without a name, and nobody else', async () => {
  await turnOn(lena, lenaPhone, phone, { language: 'sq' }); await turnOn(lena, lenaLaptop, laptop); await turnOn(arben, arbenPhone, other);
  const news = await notice(lena);
  assert.deepEqual(await deliver(), [{ status: 200, sent: 2 }]);
  assert.deepEqual(sent.map(call => call.url).sort(), [laptop.address, phone.address]);
  const { headers, body } = sent.find(call => call.url === phone.address);
  assert.deepEqual(phone.open(body), { id: news, title: 'Mbërritën para', body: 'Hap Alprax për të parë kush i dërgoi.', url: 'history' });
  const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(headers.Authorization);
  assert.equal(key, (await post('key')).key);
  const said = claims(token, ours.publicKey, 'ES256');
  assert.deepEqual([said.aud, said.sub], ['https://fcm.googleapis.com', 'https://site.example']);
  assert.ok(said.exp - Date.now() / 1000 < 86_400);
  assert.deepEqual(await rows('select * from phone_notices.waiting'), []);
});
test('a ticket works once, and a made-up one never', async () => {
  await turnOn(lena, lenaPhone, phone); await notice(lena);
  const [{ body }] = await rows('select body from net.sent');
  assert.equal((await post('send', body)).status, 200);
  for (const again of [body, {}, { ticket: 'x' }, { ticket: `${id(8)}${id(9)}` }]) assert.equal((await post('send', again)).status, 401);
  assert.equal(sent.length, 1);
});
test('signing out, here or everywhere, ends it', async () => {
  await turnOn(lena, lenaPhone, phone); await turnOn(lena, lenaLaptop, laptop);
  await db.query('delete from auth.sessions where id = $1', [lenaPhone]);
  await notice(lena); await deliver();
  assert.deepEqual(sent.map(call => call.url), [laptop.address]);
  await db.query('delete from auth.sessions where user_id = $1', [lena]);
  await notice(lena);
  assert.deepEqual(await rows('select * from net.sent'), []);
});
test('a phone tells only the person signed in on it now', async () => {
  await turnOn(lena, lenaPhone, phone); await turnOn(arben, arbenPhone, phone);
  await notice(lena); await notice(arben, 'answer'); await deliver();
  assert.deepEqual(sent.map(call => phone.open(call.body).title), ['We answered your message']);
});
test('it can be turned off, and renewed only where it is on', async () => {
  assert.equal(await turnOn(lena, lenaPhone, phone, { known: true }), false);
  assert.equal(await turnOn(lena, lenaPhone, phone), true);
  assert.equal(await turnOn(lena, lenaPhone, laptop, { known: true, language: 'de' }), true);
  assert.deepEqual(await rows('select address, language from phone_notices.devices'), [{ address: laptop.address, language: 'de' }]);
  await as(arben, arbenPhone, 'select public.stop_phone_notices()');
  assert.equal((await rows('select from phone_notices.devices')).length, 1);
  await as(lena, lenaPhone, 'select public.stop_phone_notices()');
  assert.equal((await rows('select from phone_notices.devices')).length, 0);
});
test('only a signed-in person can turn it on, for their own sign-in, at a known push service', async () => {
  await assert.rejects(turnOn(null, lenaPhone, phone), /Not signed in/);
  await assert.rejects(turnOn(null, lenaPhone, phone, { role: 'anon' }), /permission denied/);
  await assert.rejects(turnOn(guarded, guardedPhone, phone), /Not signed in/);
  await assert.rejects(turnOn(lena, arbenPhone, phone), /Not signed in/);
  await assert.rejects(turnOn(lena, null, phone), /Not signed in/);
  assert.equal(await turnOn(guarded, guardedPhone, phone, { aal: 'aal2' }), true);
  for (const address of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com@evil.example/x', 'https://127.0.0.1/x', 'https://a.b.push.apple.com/x', 'https://fcm.googleapis.com/a b', null])
    await assert.rejects(turnOn(lena, lenaPhone, { ...phone, address }), /violates/);
  for (const wrong of [{ key: null }, { secret: null }, { key: 'short' }]) await assert.rejects(turnOn(lena, lenaPhone, { ...phone, ...wrong }), /violates/);
  await assert.rejects(turnOn(lena, lenaPhone, { address: 'x'.repeat(30) }, { channel: 'iphone' }), /violates/);
  for (const call of ["public.phone_notice_take('x')", 'public.phone_notice_done(null,null,null)']) await assert.rejects(as(lena, lenaPhone, `select ${call}`), /permission denied/);
  await assert.rejects(as(lena, lenaPhone, 'select * from phone_notices.devices'), /permission denied/);
});
test('a phone that is gone is forgotten, and only one that failed is tried again', async () => {
  await turnOn(lena, lenaPhone, phone); await turnOn(lena, lenaLaptop, laptop); await olderPhones();
  answers = { [phone.address]: 410, [laptop.address]: new Error('no connection') };
  await notice(lena); await deliver();
  assert.deepEqual(await rows('select address from phone_notices.devices'), [{ address: laptop.address }]);
  await db.exec('select phone_notices.go_on()');
  assert.deepEqual(await rows('select * from net.sent'), []); // Not before a minute has passed.
  await turnOn(arben, arbenPhone, phone); await turnOn(lena, lenaPhone, other); // Turned on later: no old news.
  answers = {}; sent = [];
  await db.exec("update phone_notices.waiting set again_at = now(); select phone_notices.go_on()");
  await deliver();
  assert.deepEqual(sent.map(call => call.url), [laptop.address]);
  assert.deepEqual(await rows('select * from phone_notices.waiting'), []);
});
test('a new address that its push service does not know yet is tried again, not forgotten', async () => {
  await turnOn(lena, lenaPhone, phone); await olderPhones(); await turnOn(lena, lenaPhone, other); // A changed address is new too.
  answers = { [other.address]: 404 };
  await notice(lena); await deliver();
  assert.deepEqual(await rows('select address from phone_notices.devices'), [{ address: other.address }]);
  const again = async () => { sent = []; await db.exec('update phone_notices.waiting set again_at = now(); select phone_notices.go_on()'); await deliver(); return sent.length; };
  assert.equal(await again(), 1);
  await olderPhones(); await turnOn(lena, lenaPhone, other); // Renewing the same address doesn't make it new.
  assert.equal(await again(), 1);
  assert.deepEqual([await rows('select * from phone_notices.devices'), await rows('select * from phone_notices.waiting')], [[], []]);
});
test('a lost call is made again, but not after an hour or once it was read in the app', async () => {
  await turnOn(lena, lenaPhone, phone);
  const first = await notice(lena), second = await notice(lena);
  await db.exec('delete from net.sent');
  await db.query("update phone_notices.waiting set again_at = now(), since = case when notice = $1 then now() - interval '61 minutes' else now() end", [first]);
  await db.exec('select phone_notices.go_on()');
  assert.deepEqual(await rows('select notice, times from phone_notices.waiting'), [{ notice: second, times: 2 }]);
  await db.exec('update account_service.notices set read_at = now()');
  assert.deepEqual(await deliver(), [{ status: 200, sent: 0 }]);
  assert.deepEqual([sent, await rows('select * from phone_notices.waiting')], [[], []]);
});
test('"delivered" stays inside the app, and every other kind has words in each language', async () => {
  await turnOn(lena, lenaPhone, phone);
  await notice(lena, 'delivered');
  assert.deepEqual(await rows('select * from net.sent'), []);
  const [{ rule }] = await rows("select pg_get_constraintdef(oid) as rule from pg_constraint where conname = 'notices_kind_check'");
  for (const [, kind] of rule.matchAll(/'(\w+)'/g)) {
    if (kind === 'delivered') continue;
    const titles = ['en', 'de', 'sq'].map(language => shared.messageFor('1', kind, language)?.title);
    assert.equal(new Set(titles).size, 3, kind); assert.ok(titles.every(Boolean), kind);
  }
});
test('a failure here never stops a payment notice or a sign-in', async () => {
  await turnOn(lena, lenaPhone, phone);
  await db.exec("alter function net.http_post(text, jsonb, jsonb, jsonb, int) rename to lost");
  try { await notice(lena); await db.query('insert into auth.sessions(user_id) values ($1)', [lena]); }
  finally { await db.exec("alter function net.lost(text, jsonb, jsonb, jsonb, int) rename to http_post"); }
  assert.equal((await rows('select from account_service.notices')).length, 2);
});
test('a new sign-in is told to the phones that were there before', async () => {
  await turnOn(lena, lenaPhone, phone);
  await db.query('insert into auth.sessions(user_id) values ($1)', [lena]);
  await deliver();
  assert.deepEqual(sent.map(call => phone.open(call.body).url), ['profile/safety']);
});
test('nothing is sent without the server address, and nothing breaks without the keys', async () => {
  await turnOn(lena, lenaPhone, phone);
  env.PUSH_WEB_KEY = undefined;
  await notice(lena);
  assert.deepEqual(await deliver(), [{ status: 200, sent: 0 }]);
  assert.equal((await post('key')).status, 503);
  await db.exec('delete from phone_notices.server');
  await notice(lena);
  assert.deepEqual([await rows('select * from net.sent'), await rows('select * from phone_notices.waiting')], [[], []]);
});
test('Android and iPhone get it from Google and Apple once their keys are set', async () => {
  const android = 'fcm:token_'.repeat(5), iphone = 'ab'.repeat(32);
  await turnOn(lena, lenaPhone, { address: android }, { channel: 'android', language: 'de' });
  await turnOn(lena, lenaLaptop, { address: iphone }, { channel: 'iphone' });
  await notice(lena); await deliver();
  assert.deepEqual(sent, []); // No keys yet.
  Object.assign(env, { PUSH_ANDROID_ACCOUNT: JSON.stringify({ project_id: 'alprax-test', client_email: 'push@example.invalid', private_key: pem(firebaseKeys.privateKey) }),
    PUSH_APPLE_KEY: pem(appleKeys.privateKey), PUSH_APPLE_KEY_ID: 'KEY', PUSH_APPLE_TEAM_ID: 'TEAM' });
  const google = 'https://fcm.googleapis.com/v1/projects/alprax-test/messages:send', apple = `https://api.push.apple.com/3/device/${iphone}`;
  answers = { 'https://oauth2.googleapis.com/token': { body: { access_token: 'let-me-in' } }, [apple]: 200 };
  const news = await notice(lena); await deliver();
  const call = url => sent.find(one => one.url === url);
  assert.equal(claims(call('https://oauth2.googleapis.com/token').body.get('assertion'), firebaseKeys.publicKey, 'RS256').iss, 'push@example.invalid');
  assert.equal(call(google).headers.Authorization, 'Bearer let-me-in');
  const { message } = JSON.parse(call(google).body);
  assert.deepEqual([message.token, message.notification.title, message.data], [android, 'Geld ist angekommen', { url: 'history' }]);
  const said = claims(call(apple).headers.authorization.replace('bearer ', ''), appleKeys.publicKey, 'ES256');
  assert.deepEqual([said.iss, said.kid, call(apple).headers['apns-collapse-id']], ['TEAM', 'KEY', news]);
  assert.equal(JSON.parse(call(apple).body).aps.alert.title, 'Money arrived');
  await olderPhones();
  answers = { ...answers, [google]: 404, [apple]: { status: 400, body: { reason: 'BadDeviceToken' } } };
  await notice(lena); await deliver();
  assert.deepEqual(await rows('select * from phone_notices.devices'), []);
});
test('the data file lists the phones, without their addresses, and still has terms, sign-ins and ID checks', async () => {
  await turnOn(lena, lenaPhone, phone, { language: 'de' });
  const [{ data }] = await as(lena, lenaPhone, 'select public.my_data() as data');
  assert.deepEqual(data.phones.map(({ kind, language }) => ({ kind, language })), [{ kind: 'web', language: 'de' }]);
  assert.ok(!JSON.stringify(data).includes(phone.address));
  // Both migrations replace my_data, so this one has to keep what the other one added.
  assert.deepEqual([data.terms, data.sign_ins.length, data.id_checks], [[], 2, []]);
});
