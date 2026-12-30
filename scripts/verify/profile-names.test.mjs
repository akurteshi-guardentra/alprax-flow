import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Runs the real migration in a throwaway in-memory database.
test('keeps names readable and refuses ones that pass for Alprax', async () => {
  const sql = await readFile(new URL('../../supabase/migrations/20261229170000_clean_profile_names.sql', import.meta.url), 'utf8');
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin;
    create table public.profiles(id int primary key, full_name text, country text);
    insert into public.profiles values (1, 'Alprax from before', 'XK'), (2, null, 'XK');`);
  await db.exec(sql); await db.exec(sql);
  const save = async name => (await db.query('update public.profiles set full_name=$1 where id=2 returning full_name', [name])).rows[0].full_name;
  for (const [typed, kept] of [['Arta Krasniqi', 'Arta Krasniqi'], ['  Zoë \t\n Müller-Çela ', 'Zoë Müller-Çela'], ['Иван Петров', 'Иван Петров'],
    ['\u202EatrA\u202C\u200B K', 'atrA K'], [' \u200B ', null], ['', null], [null, null], ['x'.repeat(5000), 'x'.repeat(100)], ["O'Neil", "O'Neil"]])
    assert.equal(await save(typed), kept, JSON.stringify(typed)?.slice(0, 40));
  for (const name of ['Alprax Support', 'ALPRAX', 'A l p r a x', 'Al\u200Bprax', 'Ålpráx', 'Аlрrах', 'A1prax', 'Ａｌｐｒａｘ'])
    await assert.rejects(save(name), /Name not allowed/, name);
  // Someone with an older name can still change the rest.
  await db.query(`update public.profiles set country='AL', full_name=full_name where id=1`);
  await db.close();
});
