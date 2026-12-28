-- People choose one @username, once, so others can find them without their email.
--
-- 1. Claimed names live in a private table. A name is never changed or given to
--    anyone else, also not after its account is deleted: money sent to an old
--    name must not reach a new person.
-- 2. find_person matches only claimed names. profiles.username is free text that
--    its owner can change at any time, so it no longer counts.
--
-- Needs 20261225120000_find_person.sql. Safe to run more than once. It does not
-- modify or delete existing rows.

CREATE TABLE IF NOT EXISTS person_search.usernames (
  name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9]*([._][a-z0-9]+)*$' AND length(name) BETWEEN 3 AND 20),
  -- On purpose no reference to auth.users: the name stays taken.
  owner uuid NOT NULL UNIQUE,
  claimed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- lena.huber, lena_huber and lenahuber are too easy to mix up, so only one of them can exist.
CREATE UNIQUE INDEX IF NOT EXISTS usernames_look ON person_search.usernames (translate(name, '._', ''));
CREATE TABLE IF NOT EXISTS person_search.username_checks (
  caller uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS username_checks_caller_at ON person_search.username_checks (caller, at);
ALTER TABLE person_search.usernames ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_search.username_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON person_search.usernames, person_search.username_checks FROM PUBLIC, anon, authenticated, service_role;

-- The signed-in user, once any sign-in code has been entered.
CREATE OR REPLACE FUNCTION person_search.signed_in_user() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := auth.uid();
BEGIN
  IF me IS NULL OR (coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
    AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = me AND f.status = 'verified'))
  THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501'; END IF;
  RETURN me;
END;
$$;
REVOKE ALL ON FUNCTION person_search.signed_in_user() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_username() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.name FROM person_search.usernames u WHERE u.owner = person_search.signed_in_user();
$$;

-- Checks a name, and with p_save also keeps it for the caller. Answers one of:
-- free, saved, taken, reserved, invalid, have_one, too_many.
CREATE OR REPLACE FUNCTION public.choose_username(p_name text, p_save boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  me uuid := person_search.signed_in_user();
  wanted text := lower(btrim(coalesce(p_name, '')));
  look text;
  mine text;
BEGIN
  IF length(wanted) NOT BETWEEN 3 AND 20 OR wanted !~ '^[a-z][a-z0-9]*([._][a-z0-9]+)*$' THEN RETURN 'invalid'; END IF;
  -- One at a time per account, so parallel requests can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('choose_username:' || me::text, 0));
  SELECT u.name INTO mine FROM person_search.usernames u WHERE u.owner = me;
  IF mine = wanted THEN RETURN 'saved'; ELSIF mine IS NOT NULL THEN RETURN 'have_one'; END IF;

  -- An answer reveals which names exist, so nobody may ask without end.
  DELETE FROM person_search.username_checks c WHERE c.caller = me AND c.at < clock_timestamp() - interval '1 day';
  IF (SELECT count(*) >= 200 OR count(*) FILTER (WHERE c.at > clock_timestamp() - interval '10 minutes') >= 60
      FROM person_search.username_checks c WHERE c.caller = me)
  THEN RETURN 'too_many'; END IF;
  INSERT INTO person_search.username_checks (caller) VALUES (me);

  look := translate(wanted, '._', '');
  -- Names that could pass for Alprax itself.
  IF look LIKE '%alprax%' OR look IN ('admin', 'administrator', 'support', 'help', 'helpdesk', 'service', 'official', 'security',
    'team', 'staff', 'info', 'contact', 'bank', 'payment', 'payments', 'refund', 'refunds', 'system', 'root', 'moderator', 'everyone', 'username')
  THEN RETURN 'reserved'; END IF;
  IF EXISTS (SELECT 1 FROM person_search.usernames u WHERE translate(u.name, '._', '') = look) THEN RETURN 'taken'; END IF;
  IF NOT coalesce(p_save, false) THEN RETURN 'free'; END IF;
  BEGIN
    INSERT INTO person_search.usernames (name, owner) VALUES (wanted, me);
  EXCEPTION WHEN unique_violation THEN RETURN 'taken'; -- Someone was a moment faster.
  END;
  RETURN 'saved';
END;
$$;
REVOKE ALL ON FUNCTION public.my_username(), public.choose_username(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_username(), public.choose_username(text, boolean) TO authenticated;

-- As in 20261225120000_find_person.sql, except that a username must be claimed.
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
    SELECT array_agg(u.id) INTO found FROM person_search.usernames n JOIN auth.users u ON u.id = n.owner WHERE n.name = lower(p_value);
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
