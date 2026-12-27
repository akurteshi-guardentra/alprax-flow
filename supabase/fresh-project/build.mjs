// Prints the SQL that brings the prod project's database up to date, as one
// transaction: everything is applied, or nothing.
//
//   node supabase/fresh-project/build.mjs            for a new, empty project
//   node supabase/fresh-project/build.mjs a.sql b.sql
//                                                    these are already applied
//
// Which files a project has is kept in its table alprax_setup.applied.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const baseline = 'baseline.sql';
const firstMigration = '20261224210000';
// Gives every table the sign-in code rule, so it runs again after any change.
const signInRule = '20261225110000_require_second_sign_in_step.sql';

export const migrations = () => readdirSync(new URL('../migrations/', import.meta.url))
  .filter(name => name.endsWith('.sql') && name >= firstMigration).sort();

// The whole build is one transaction, so a file can't have its own.
const migration = name => read(`../migrations/${name}`).replace(/^(BEGIN|COMMIT);[ \t]*$/gim, '');

export function build(applied = []) {
  const known = [baseline, ...migrations()];
  const unknown = applied.filter(name => !known.includes(name));
  if (unknown.length) throw new Error(`Applied files that are not in this version: ${unknown.join(', ')}`);
  if (applied.length && !applied.includes(baseline)) throw new Error('This project was not built from baseline.sql');

  const steps = ['BEGIN;'];
  if (!applied.length) {
    steps.push(`DO $$ BEGIN
  IF to_regnamespace('alprax_setup') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm'))
  THEN RAISE EXCEPTION 'This project is not empty'; END IF;
END; $$;
CREATE SCHEMA alprax_setup;
REVOKE ALL ON SCHEMA alprax_setup FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE alprax_setup.applied (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE alprax_setup.applied ENABLE ROW LEVEL SECURITY;`);
  }
  for (const name of known.filter(name => !applied.includes(name))) {
    steps.push(`-- ${name}`, name === baseline ? read(baseline) : migration(name),
      // A second run at the same moment fails here and changes nothing.
      `INSERT INTO alprax_setup.applied (name) VALUES ('${name}');`);
  }
  steps.push('-- Closing steps', migration(signInRule), read('check.sql'), 'COMMIT;');
  return steps.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(build(process.argv.slice(2)));
