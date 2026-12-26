-- Accounts with an authenticator app must have entered their code before the
-- database shows or changes anything for them. Accounts without one are unaffected.
-- Run this again after adding a table: only tables that exist now get the rule.
BEGIN;

-- Owner rights are needed because signed-in users cannot read auth.mfa_factors.
-- It answers only about the caller, so it reveals nothing about anyone else.
CREATE OR REPLACE FUNCTION public.second_sign_in_step_done()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    OR NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors
      WHERE user_id = auth.uid() AND status = 'verified'
    );
$$;
REVOKE ALL ON FUNCTION public.second_sign_in_step_done() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.second_sign_in_step_done() TO authenticated, service_role;

DO $$
DECLARE target record;
BEGIN
  FOR target IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND c.relrowsecurity
      AND (n.nspname = 'public' OR (n.nspname = 'storage' AND c.relname = 'objects'))
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Second sign-in step required" ON %I.%I', target.nspname, target.relname);
    -- RESTRICTIVE: this is added on top of every other rule and never opens anything.
    EXECUTE format('CREATE POLICY "Second sign-in step required" ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.second_sign_in_step_done())) WITH CHECK ((SELECT public.second_sign_in_step_done()))',
      target.nspname, target.relname);
  END LOOP;
END;
$$;

COMMIT;
