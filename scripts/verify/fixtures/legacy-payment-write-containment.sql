-- Local cutover candidate only. Not a deployment migration or approval to apply live.
-- Run within a transaction. Preserve existing SELECT policies and backend privileges.
DO $$
DECLARE target text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;
  FOREACH target IN ARRAY ARRAY['orders','payment_intents','funding_transactions'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=target
      AND (pg_has_role('anon',c.relowner,'USAGE') OR pg_has_role('authenticated',c.relowner,'USAGE')))
    THEN RAISE EXCEPTION 'Browser table ownership requires reconciliation'; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_insert_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_update_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_delete_denied ON public.%I', target);
    EXECUTE format('CREATE POLICY alprax_browser_insert_denied ON public.%I AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_update_denied ON public.%I AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_delete_denied ON public.%I AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (false)', target);
    -- RLS cannot contain TRUNCATE or schema-altering capabilities inherited elsewhere.
    IF has_table_privilege('anon', format('public.%I', target), 'TRUNCATE')
      OR has_table_privilege('authenticated', format('public.%I', target), 'TRUNCATE')
      OR has_table_privilege('anon', format('public.%I', target), 'TRIGGER')
      OR has_table_privilege('authenticated', format('public.%I', target), 'TRIGGER')
      OR has_any_column_privilege('anon', format('public.%I', target), 'REFERENCES')
      OR has_any_column_privilege('authenticated', format('public.%I', target), 'REFERENCES')
    THEN RAISE EXCEPTION 'Inherited browser privileges require reconciliation'; END IF;
  END LOOP;
END;
$$;
