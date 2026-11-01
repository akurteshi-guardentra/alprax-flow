-- Synthetic local test overlay only. Not a migration or a production policy.
-- The harness owns assurance_fixture, roles, grants and permissive policies.
-- fixture.owner/fixture.aal simulate a trusted gateway; they do NOT verify JWTs.
-- Direct SQL callers can set these settings: never deploy these helpers as authorization.
DO $$
DECLARE target text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fixture_authenticated' AND NOT rolsuper AND NOT rolbypassrls)
    THEN RAISE EXCEPTION 'Synthetic authenticated role missing or bypassing RLS'; END IF;
  FOREACH target IN ARRAY ARRAY['sensitive_records','denied_financial'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='assurance_fixture' AND c.relname=target AND c.relkind='r' AND c.relrowsecurity
        AND NOT pg_has_role('fixture_authenticated', c.relowner, 'USAGE')
    ) THEN RAISE EXCEPTION 'Synthetic RLS table precondition failed'; END IF;
    IF EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname='assurance_fixture' AND tablename=target
        AND policyname='assurance_owner_boundary'
    ) THEN RAISE EXCEPTION 'Synthetic assurance overlay already installed'; END IF;
  END LOOP;
  -- Single DO statement is atomic: validation failure leaves both tables unchanged.
  CREATE POLICY assurance_owner_boundary ON assurance_fixture.sensitive_records
    AS RESTRICTIVE FOR ALL TO fixture_authenticated
    USING (owner_id = current_setting('fixture.owner', true) AND current_setting('fixture.aal', true) = 'aal2')
    WITH CHECK (owner_id = current_setting('fixture.owner', true) AND current_setting('fixture.aal', true) = 'aal2');
  CREATE POLICY assurance_owner_boundary ON assurance_fixture.denied_financial
    AS RESTRICTIVE FOR ALL TO fixture_authenticated
    USING (owner_id = current_setting('fixture.owner', true) AND current_setting('fixture.aal', true) = 'aal2')
    WITH CHECK (owner_id = current_setting('fixture.owner', true) AND current_setting('fixture.aal', true) = 'aal2');
END $$;
