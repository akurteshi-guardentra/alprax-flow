-- Lets everyone send test money without an ID check while identity_checks.settings
-- says so. The owner decided this for the test, because the check scans people's faces.
--
-- 1. It starts as before: a check is needed. Only the dev workflow switches it off.
-- 2. It counts only on Stellar's testnet. Real money always needs a passed check.
-- 3. While no check is needed, nobody can start one, also not with an older app.
--
-- Needs 20261227170000_id_check_before_sending.sql.

CREATE TABLE identity_checks.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  needed_on_testnet boolean NOT NULL DEFAULT true
);
INSERT INTO identity_checks.settings DEFAULT VALUES;
ALTER TABLE identity_checks.settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity_checks.settings FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION identity_checks.passed(p_owner uuid, p_network text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT s.state = 'approved' FROM identity_checks.sessions s
      WHERE s.owner = p_owner AND s.state IN ('approved', 'checking', 'declined')
      ORDER BY s.started_at DESC LIMIT 1), false)
    OR (p_network = 'Test SDF Network ; September 2015'
      AND (EXISTS (SELECT 1 FROM identity_checks.test_accounts a WHERE a.owner = p_owner)
        OR EXISTS (SELECT 1 FROM identity_checks.settings s WHERE NOT s.needed_on_testnet)));
$$;

-- For the function identity-check. All checks are test ones for now, so this setting decides.
CREATE FUNCTION public.identity_check_needed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT s.needed_on_testnet FROM identity_checks.settings s), true);
$$;
REVOKE ALL ON FUNCTION public.identity_check_needed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.identity_check_needed() TO service_role;
