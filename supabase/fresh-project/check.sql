-- Closing checks. build.mjs runs them last, inside the same transaction, so a
-- project that fails one is left exactly as it was.
DO $$
DECLARE found text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Tables without row rules: %', found; END IF;

  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid
        AND p.polname = 'Second sign-in step required' AND NOT p.polpermissive);
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Tables open before the sign-in code: %', found; END IF;

  -- A view reads with its owner's rights unless it is told not to.
  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND (c.relkind = 'm'
      OR (c.relkind = 'v' AND NOT coalesce(c.reloptions::text ~* 'security_invoker=(true|on|1|yes)', false)));
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Views that skip the row rules: %', found; END IF;

  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v')
      AND (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'));
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Tables that signed-out visitors can use: %', found; END IF;

  -- Row rules don't cover these.
  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND has_table_privilege('authenticated', c.oid, 'TRUNCATE, REFERENCES, TRIGGER');
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Tables with owner-like rights for users: %', found; END IF;

  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('orders', 'payment_intents',
      'funding_transactions', 'kyc_verifications', 'wallet_balances', 'user_wallets', 'user_roles')
      AND has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE');
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Backend records that users can write: %', found; END IF;

  -- A new project gives the backend nothing by itself, so a migration must.
  SELECT string_agg(c.relname, ', ') INTO found FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND NOT has_table_privilege('service_role', c.oid, 'SELECT');
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Tables the backend cannot read: %', found; END IF;

  -- Trigger functions can't be called directly.
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO found FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
      AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Functions that signed-out visitors can call: %', found; END IF;

  -- Our own schemas other than public are for the backend only.
  SELECT string_agg(n.nspname, ', ') INTO found FROM pg_namespace n
    WHERE n.nspname <> 'public' AND n.nspowner = 'postgres'::regrole
      AND n.nspname NOT IN ('extensions', 'graphql', 'graphql_public', 'storage', 'auth', 'realtime', 'vault', 'pgbouncer')
      AND (has_schema_privilege('anon', n.oid, 'USAGE') OR has_schema_privilege('authenticated', n.oid, 'USAGE'));
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Private schemas open to the browser: %', found; END IF;
END;
$$;
