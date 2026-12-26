-- Tells a person which part of their ID check went wrong: ID, face, phone or address.
--
-- A match on a sanctions or political-exposure list is on purpose not one of the
-- parts. The person must not learn of it here, so the backend never sends it.
--
-- Needs 20261226170000_identity_checks.sql. Safe to run more than once. It does
-- not modify or delete existing rows.

CREATE TABLE IF NOT EXISTS identity_checks.problems (
  session_id uuid NOT NULL REFERENCES identity_checks.sessions(session_id) ON DELETE CASCADE,
  part text NOT NULL CHECK (part IN ('id', 'face', 'phone', 'address')),
  PRIMARY KEY (session_id, part)
);
ALTER TABLE identity_checks.problems ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity_checks.problems FROM PUBLIC, anon, authenticated, service_role;

-- As before, and it also replaces the check's problems. Older callers leave p_problems out.
DROP FUNCTION IF EXISTS public.identity_check_result(uuid, uuid, text, timestamptz);
CREATE OR REPLACE FUNCTION public.identity_check_result(p_owner uuid, p_session uuid, p_state text, p_at timestamptz, p_problems text[] DEFAULT '{}')
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  -- The update locks the row, so two results for one check can't mix.
  UPDATE identity_checks.sessions s SET state = p_state, result_at = p_at
    WHERE s.session_id = p_session AND s.owner = p_owner AND p_at >= coalesce(s.result_at, '-infinity');
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM identity_checks.problems p WHERE p.session_id = p_session;
  INSERT INTO identity_checks.problems (session_id, part) SELECT DISTINCT p_session, unnest(p_problems);
  RETURN true;
END;
$$;

-- The caller's latest check with its problems, or null when they never started one.
CREATE OR REPLACE FUNCTION public.my_identity_check_details() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('state', s.state, 'problems',
      (SELECT coalesce(jsonb_agg(p.part ORDER BY p.part), '[]') FROM identity_checks.problems p WHERE p.session_id = s.session_id))
    FROM identity_checks.sessions s WHERE s.owner = person_search.signed_in_user()
    ORDER BY s.started_at DESC LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.identity_check_result(uuid, uuid, text, timestamptz, text[]), public.my_identity_check_details()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.identity_check_result(uuid, uuid, text, timestamptz, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.my_identity_check_details() TO authenticated;
