-- ID checks run by a provider (Didit), in its test mode only.
--
-- 1. Only the backend writes here. A person can read just the state of their
--    own latest check, never the provider's details.
-- 2. No photos, documents or personal details are stored, only the outcome.
-- 3. Test results stay here. They never change profiles.kyc_level. Going live
--    needs a migration of its own, because environment accepts only 'sandbox'.
--
-- Needs person_search.signed_in_user() from 20261226150000_usernames.sql.
-- Safe to run more than once. It does not modify or delete existing rows.

CREATE SCHEMA IF NOT EXISTS identity_checks;
REVOKE ALL ON SCHEMA identity_checks FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS identity_checks.attempts (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS attempts_owner_at ON identity_checks.attempts (owner, at);

CREATE TABLE IF NOT EXISTS identity_checks.sessions (
  session_id uuid PRIMARY KEY,
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment = 'sandbox'),
  state text NOT NULL DEFAULT 'started' CHECK (state IN ('started', 'checking', 'approved', 'declined', 'closed')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- When the provider made the newest result we know of.
  result_at timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_owner_started ON identity_checks.sessions (owner, started_at DESC);
ALTER TABLE identity_checks.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity_checks.sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity_checks.attempts, identity_checks.sessions FROM PUBLIC, anon, authenticated, service_role;

-- Counts one attempt. False means too many today.
CREATE OR REPLACE FUNCTION public.identity_check_attempt(p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  -- One at a time per account, so parallel requests can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('identity_check:' || p_owner::text, 0));
  DELETE FROM identity_checks.attempts a WHERE a.owner = p_owner AND a.at < clock_timestamp() - interval '1 day';
  IF (SELECT count(*) >= 20 FROM identity_checks.attempts a WHERE a.owner = p_owner) THEN RETURN false; END IF;
  INSERT INTO identity_checks.attempts (owner) VALUES (p_owner);
  RETURN true;
END;
$$;

-- Remembers whose check this is. The provider gives an unfinished one again,
-- so the same check may arrive twice, but never for someone else.
CREATE OR REPLACE FUNCTION public.identity_check_started(p_owner uuid, p_session uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO identity_checks.sessions (session_id, owner, environment) VALUES (p_session, p_owner, 'sandbox')
    ON CONFLICT (session_id) DO NOTHING;
  RETURN EXISTS (SELECT 1 FROM identity_checks.sessions s WHERE s.session_id = p_session AND s.owner = p_owner);
END;
$$;

-- Keeps a result. False means it was for an unknown check or is out of date.
CREATE OR REPLACE FUNCTION public.identity_check_result(p_owner uuid, p_session uuid, p_state text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity_checks.sessions s SET state = p_state, result_at = p_at
    WHERE s.session_id = p_session AND s.owner = p_owner AND p_at >= coalesce(s.result_at, '-infinity');
  RETURN FOUND;
END;
$$;

-- The state of the caller's latest check, or null when they never started one.
CREATE OR REPLACE FUNCTION public.my_identity_check() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.state FROM identity_checks.sessions s WHERE s.owner = person_search.signed_in_user()
    ORDER BY s.started_at DESC LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.identity_check_attempt(uuid), public.identity_check_started(uuid, uuid),
  public.identity_check_result(uuid, uuid, text, timestamptz), public.my_identity_check() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.identity_check_attempt(uuid), public.identity_check_started(uuid, uuid),
  public.identity_check_result(uuid, uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.my_identity_check() TO authenticated;
