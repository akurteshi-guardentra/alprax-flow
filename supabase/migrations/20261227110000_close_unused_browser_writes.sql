-- The app no longer writes most of these tables from the browser, so browser
-- roles become read-only on them. Two tables stay open for adding a row of your
-- own, which the app needs, but a saved row can no longer be changed or removed.
-- Existing SELECT policies and service_role access are kept.
--
-- stellar_transactions remains a note written by the user (who a payment was
-- for). Never treat it as proof of a payment: the ledger is the proof.
--
-- Safe to run more than once. It does not modify or delete existing rows.
-- Tables missing from a database are skipped.
DO $$
DECLARE target text; writer text; can_add boolean; writes text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;
  FOREACH target IN ARRAY ARRAY['transactions','exchanges','transaction_queue','batch_transfers','batch_transfer_items',
    'verification_attempts','referral_codes','family_groups','family_members','payment_errors',
    'stellar_transactions','stellar_accounts'] LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN CONTINUE; END IF;
    can_add := target IN ('stellar_transactions','stellar_accounts');
    IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass(format('public.%I', target))
      AND (pg_has_role('anon',c.relowner,'USAGE') OR pg_has_role('authenticated',c.relowner,'USAGE')))
    THEN RAISE EXCEPTION 'Browser table ownership requires reconciliation: %', target; END IF;
    -- A trigger or function that runs as the signed-in user would stop working.
    writes := CASE WHEN can_add THEN 'update|delete\s+from' ELSE 'insert\s+into|update|delete\s+from' END;
    SELECT p.oid::regprocedure::text INTO writer FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND NOT p.prosecdef
        AND p.prosrc ~* ('(' || writes || ')\s+("?public"?\.)?"?' || target || '\M') LIMIT 1;
    IF writer IS NOT NULL THEN RAISE EXCEPTION 'Function % writes % as the caller', writer, target; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    EXECUTE format('REVOKE INSERT ON TABLE public.%I FROM PUBLIC, anon', target);
    IF NOT can_add THEN EXECUTE format('REVOKE INSERT ON TABLE public.%I FROM authenticated', target); END IF;
    -- Restrictive policies keep writes closed even if a grant or a permissive
    -- policy is added back later.
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_insert_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_update_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_delete_denied ON public.%I', target);
    EXECUTE format('CREATE POLICY alprax_browser_insert_denied ON public.%I AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (%s)',
      target, CASE WHEN can_add THEN '(SELECT auth.uid()) = user_id' ELSE 'false' END);
    EXECUTE format('CREATE POLICY alprax_browser_update_denied ON public.%I AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_delete_denied ON public.%I AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (false)', target);
  END LOOP;
END;
$$;
