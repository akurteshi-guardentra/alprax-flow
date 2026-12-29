-- Signed-out visitors (anon) need nothing in the public schema: every screen
-- that reads or saves data asks for a sign-in first. A new project is already
-- built this way (supabase/fresh-project). This does the same for an older one.
--
-- Signed-in people keep what they can do today, except for owner-like rights
-- that no app uses. Roles and stored card details are written by the backend.
--
-- Safe to run more than once. It does not modify or delete rows. Run it again
-- after adding a table.
DO $$
DECLARE target text; still_open text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;

  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;
  FOREACH target IN ARRAY ARRAY['user_roles','payment_method_credentials'] LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM authenticated', target);
  END LOOP;

  -- The same for what is added later by the role that runs this.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;

  -- Another owner's object keeps its rights when revoked here, so look.
  SELECT string_agg(name, ', ') INTO still_open FROM (
    SELECT c.relname::text AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r','p','v','m','f')
      AND (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
    UNION ALL
    SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND has_function_privilege('anon', p.oid, 'EXECUTE')) open_items;
  IF still_open IS NOT NULL THEN RAISE EXCEPTION 'Signed-out visitors can still use: %', still_open; END IF;
END;
$$;
