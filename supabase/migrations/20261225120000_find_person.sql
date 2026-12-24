-- Find one person by exact email, verified phone or username before sending.
-- Only the find-user-by-email Edge Function may call it, with a verified p_caller.
-- Searches are limited per account, because an answer reveals who has an account.

CREATE SCHEMA IF NOT EXISTS person_search;
REVOKE ALL ON SCHEMA person_search FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS person_search.searches (
  caller uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS searches_caller_at ON person_search.searches (caller, at);
ALTER TABLE person_search.searches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON person_search.searches FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.find_person(p_caller uuid, p_kind text, p_value text)
RETURNS TABLE (user_id uuid, email text, display_name text, country text, has_stellar_account boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE found uuid[]; words text[];
BEGIN
  IF p_caller IS NULL OR p_value IS NULL OR p_value = '' OR p_kind IS NULL OR p_kind NOT IN ('email', 'phone', 'username')
  THEN RAISE EXCEPTION 'Invalid search'; END IF;

  -- One search at a time per account, so parallel requests can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('find_person:' || p_caller::text, 0));
  DELETE FROM person_search.searches s WHERE s.caller = p_caller AND s.at < clock_timestamp() - interval '1 day';
  IF (SELECT count(*) >= 100 OR count(*) FILTER (WHERE s.at > clock_timestamp() - interval '10 minutes') >= 20
      FROM person_search.searches s WHERE s.caller = p_caller)
  THEN RAISE EXCEPTION 'Too many searches' USING ERRCODE = 'PT429'; END IF;
  INSERT INTO person_search.searches (caller) VALUES (p_caller);

  -- Email and phone count only once verified. profiles.phone_number is whatever
  -- the user typed, so matching it would let anyone receive for someone else's number.
  IF p_kind = 'email' THEN
    SELECT array_agg(u.id) INTO found FROM auth.users u WHERE lower(u.email) = lower(p_value) AND u.email_confirmed_at IS NOT NULL;
  ELSIF p_kind = 'phone' THEN
    SELECT array_agg(u.id) INTO found FROM auth.users u WHERE u.phone = ltrim(p_value, '+') AND u.phone_confirmed_at IS NOT NULL;
  ELSE
    SELECT array_agg(p.id) INTO found FROM public.profiles p WHERE lower(p.username) = lower(p_value);
  END IF;
  -- An ambiguous match is no match: money must not go to a guess.
  IF coalesce(cardinality(found), 0) <> 1 OR found[1] = p_caller THEN RETURN; END IF;

  user_id := found[1];
  IF p_kind = 'email' THEN email := lower(p_value); END IF; -- Never reveal an email the caller didn't have.
  SELECT regexp_split_to_array(nullif(btrim(p.full_name), ''), '\s+'), p.country INTO words, country
    FROM public.profiles p WHERE p.id = found[1];
  IF words IS NOT NULL THEN
    display_name := left(words[1], 40)
      || CASE WHEN cardinality(words) > 1 THEN ' ' || upper(left(words[cardinality(words)], 1)) || '.' ELSE '' END;
  END IF;
  has_stellar_account := EXISTS (SELECT 1 FROM public.stellar_accounts a WHERE a.user_id = found[1]);
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.find_person(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_person(uuid, text, text) TO service_role;
