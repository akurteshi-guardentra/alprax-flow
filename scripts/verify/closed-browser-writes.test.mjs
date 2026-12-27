import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database.
const closed = ['transactions', 'exchanges', 'transaction_queue', 'batch_transfers', 'batch_transfer_items',
  'verification_attempts', 'referral_codes', 'family_groups', 'family_members', 'payment_errors'];
const addOnly = ['stellar_transactions', 'stellar_accounts'];
const present = [...closed.filter(name => name !== 'exchanges'), ...addOnly]; // One table is missing on purpose.
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
let db, migration;

before(async () => {
  migration = await readFile(new URL('../../supabase/migrations/20261227110000_close_unused_browser_writes.sql', import.meta.url), 'utf8');
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  // Wide open on purpose, so only the migration can be what closes them.
  for (const name of present) await db.exec(`create table public.${name}(user_id uuid, note text);
    alter table public.${name} enable row level security;
    create policy open on public.${name} for all using (true) with check (true);
    insert into public.${name} values ('${owner}', 'before');`);
  await db.exec(migration);
  await db.exec(migration); // Applying twice must be harmless.
});
after(async () => { await db?.close(); });
async function as(role, run) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [role === 'authenticated' ? owner : '']);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec('ROLLBACK'); }
}
const insert = (name, who = owner) => `insert into public.${name} values ('${who}','x') returning note`;
const changes = name => [`update public.${name} set note='x' returning note`, `delete from public.${name} returning note`];

test('people keep reading, and cannot change or remove a row anywhere', async () => {
  for (const name of present) {
    assert.equal((await as('authenticated', () => db.query(`select note from public.${name}`))).rows.length, 1);
    for (const sql of changes(name)) for (const role of ['anon', 'authenticated'])
      await as(role, () => assert.rejects(db.query(sql), /permission denied/));
  }
});
test('only the two tables the app needs accept a new row, and only your own', async () => {
  for (const name of present) await as('anon', () => assert.rejects(db.query(insert(name)), /permission denied/));
  for (const name of present.filter(name => closed.includes(name)))
    await as('authenticated', () => assert.rejects(db.query(insert(name)), /permission denied/));
  for (const name of addOnly) {
    assert.equal((await as('authenticated', () => db.query(insert(name)))).rows.length, 1);
    await as('authenticated', () => assert.rejects(db.query(insert(name, other)), /row-level security/));
  }
});
test('the backend keeps every right', async () => {
  for (const name of present) for (const sql of [insert(name), ...changes(name)])
    assert.equal((await as('service_role', () => db.query(sql))).rows.length, 1);
});
test('writes stay closed if grants come back', async () => {
  for (const name of present) await db.exec(`grant all on public.${name} to authenticated`);
  try {
    for (const name of present) {
      for (const sql of changes(name)) assert.equal((await as('authenticated', () => db.query(sql))).rows.length, 0);
      if (closed.includes(name)) await as('authenticated', () => assert.rejects(db.query(insert(name)), /row-level security/));
    }
  } finally { await db.exec(migration); }
});
test('it stops, changing nothing, if a caller-rights function would break', async () => {
  await db.exec(`create function public.fixture_writer() returns void language sql as $$ update public.stellar_accounts set note='x' $$`);
  await assert.rejects(db.exec(migration), /fixture_writer\(\) writes stellar_accounts/);
  await db.exec('drop function public.fixture_writer()');
});
test('no screen of the app needs a write that is now closed', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const { metafile } = await build({ absWorkingDir: root, entryPoints: ['src/main.tsx'], bundle: true, metafile: true, write: false,
    outdir: 'out', splitting: true, format: 'esm', tsconfig: 'tsconfig.app.json', packages: 'external', logLevel: 'error',
    loader: Object.fromEntries(['.css', '.png', '.jpg', '.svg', '.webp', '.woff2'].map(type => [type, 'empty'])) });
  const files = Object.keys(metafile.inputs).filter(file => /^src\/.*\.tsx?$/.test(file));
  assert.ok(files.length > 100, 'the app was not found');
  // These calls still exist in the files named here, but no screen may use them.
  const unused = {
    'src/hooks/useTransactions.ts': /\b(addTransaction|deleteTransaction)\b/,
    'src/services/stellar/history.ts': /\bupdateTransactionTimeline\b/,
  };
  const writes = [];
  for (const file of files) {
    const text = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
    for (const [home, calls] of Object.entries(unused)) if (file !== home) assert.doesNotMatch(text, calls, file);
    if (file in unused) continue;
    for (const [, name, action] of text.matchAll(/from\(\s*['"](\w+)['"]\s*\)\s*\.(insert|update|upsert|delete)\(/g))
      if (closed.includes(name) || (addOnly.includes(name) && action !== 'insert')) writes.push(`${file}: ${action} ${name}`);
  }
  assert.deepEqual(writes, []);
});
