// Prints the SQL that adds or removes the account for the sign-in code test on prod.
//   node scripts/verify/live-account.mjs add|remove
// Prod is closed for sign-ups, so hosting.yml adds this account just before the test and
// removes it right after. LIVE_TEST_PASSWORD is made anew each time.

/** Resend's address for tests: it takes every email and shows it to nobody. */
export const email = 'delivered@resend.dev';
const remove = `delete from auth.users where email = '${email}';`;

export function sql(action, password) {
  if (action === 'remove') return remove;
  if (action !== 'add' || !/^[a-f0-9]{48}$/.test(password ?? '')) throw new Error('Use add, with a LIVE_TEST_PASSWORD of 48 hex characters, or remove');
  return `begin;
${remove}
with person as (
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    confirmation_token, recovery_token, email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', '${email}',
    extensions.crypt('${password}', extensions.gen_salt('bf', 10)), now(), '', '', '', '',
    '{"provider":"email","providers":["email"]}', '{}', now(), now())
  returning id)
insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select id::text, id, jsonb_build_object('sub', id::text, 'email', '${email}', 'email_verified', true), 'email', now(), now() from person;
commit;`;
}

if (process.argv[1] === import.meta.filename) console.log(sql(process.argv[2], process.env.LIVE_TEST_PASSWORD));
