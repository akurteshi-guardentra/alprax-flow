-- The app never writes these tables from the browser, so browser roles become
-- read-only on them. Existing SELECT policies and service_role access are kept.
--
-- Safe to run more than once. It does not modify or delete existing rows.
-- Tables missing from a database are skipped.
DO $$
DECLARE target text; writer text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;
  FOREACH target IN ARRAY ARRAY['wallet_balances','user_wallets','user_rewards','referrals','payment_transactions',
    'payment_methods','stored_payment_methods','transfer_impact_metrics','user_auth_methods','two_factor_auth'] LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass(format('public.%I', target))
      AND (pg_has_role('anon',c.relowner,'USAGE') OR pg_has_role('authenticated',c.relowner,'USAGE')))
    THEN RAISE EXCEPTION 'Browser table ownership requires reconciliation: %', target; END IF;
    -- A trigger or function that runs as the signed-in user would stop working.
    SELECT p.oid::regprocedure::text INTO writer FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
        AND p.prosrc ~* ('(insert\s+into|update|delete\s+from)\s+("?public"?\.)?"?' || target || '\M') LIMIT 1;
    IF writer IS NOT NULL THEN RAISE EXCEPTION 'Function % writes % as the caller', writer, target; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    -- Restrictive policies keep writes closed even if a grant or a permissive
    -- policy is added back later.
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_insert_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_update_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_delete_denied ON public.%I', target);
    EXECUTE format('CREATE POLICY alprax_browser_insert_denied ON public.%I AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_update_denied ON public.%I AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_delete_denied ON public.%I AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (false)', target);
  END LOOP;
END;
$$;
