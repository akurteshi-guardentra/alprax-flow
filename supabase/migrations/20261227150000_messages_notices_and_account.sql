-- Messages to Alprax, notices for a person, their own data as a file, and asking
-- to close an account.
--
-- The tables live in a private schema with no browser access. Each public
-- function works only for the signed-in person, once any sign-in code has been
-- entered. The Alprax team answers a message by filling in help_messages.answer.
-- Nothing here deletes an account: closing one is a request the team handles.
--
-- Needs 20261225090000_stellar_payments.sql and 20261226150000_usernames.sql.
-- Safe to run more than once. It does not modify or delete existing rows.

CREATE SCHEMA IF NOT EXISTS account_service;
REVOKE ALL ON SCHEMA account_service FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS account_service.help_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answer text CHECK (length(answer) BETWEEN 1 AND 4000),
  answered_at timestamptz
);
CREATE INDEX IF NOT EXISTS help_messages_owner ON account_service.help_messages (owner, sent_at);

CREATE TABLE IF NOT EXISTS account_service.notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('arrived', 'delivered', 'sign_in', 'answer')),
  person text, -- A short name, like "Arben K."
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS notices_owner ON account_service.notices (owner, at);

-- Only what a person switched off. Sign-ins and answers can't be.
CREATE TABLE IF NOT EXISTS account_service.notices_off (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('arrived', 'delivered')),
  PRIMARY KEY (owner, kind)
);

CREATE TABLE IF NOT EXISTS account_service.closures (
  -- On purpose no reference to auth.users: shows afterwards that the person asked for it.
  owner uuid PRIMARY KEY,
  asked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  done_at timestamptz
);

ALTER TABLE account_service.help_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_service.notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_service.notices_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_service.closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA account_service FROM PUBLIC, anon, authenticated, service_role;

-- Messages -----------------------------------------------------------------

-- Answers 'sent' or 'too_many'.
CREATE OR REPLACE FUNCTION public.send_help_message(p_text text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user(); body text := btrim(coalesce(p_text, ''), E' \n\r\t');
BEGIN
  IF length(body) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid message'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('send_help_message:' || me::text, 0));
  IF (SELECT count(*) FROM account_service.help_messages m WHERE m.owner = me AND m.sent_at > clock_timestamp() - interval '1 day') >= 10
  THEN RETURN 'too_many'; END IF;
  INSERT INTO account_service.help_messages (owner, body) VALUES (me, body);
  RETURN 'sent';
END;
$$;

CREATE OR REPLACE FUNCTION public.my_help_messages()
RETURNS TABLE (id uuid, body text, sent_at timestamptz, answer text, answered_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.body, m.sent_at, m.answer, m.answered_at FROM account_service.help_messages m
    WHERE m.owner = person_search.signed_in_user() ORDER BY m.sent_at DESC LIMIT 50;
$$;

CREATE OR REPLACE FUNCTION account_service.on_answer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  NEW.answered_at := clock_timestamp();
  INSERT INTO account_service.notices (owner, kind) VALUES (NEW.owner, 'answer');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS on_answer ON account_service.help_messages;
CREATE TRIGGER on_answer BEFORE UPDATE OF answer ON account_service.help_messages
  FOR EACH ROW WHEN (NEW.answer IS NOT NULL AND NEW.answer IS DISTINCT FROM OLD.answer) EXECUTE FUNCTION account_service.on_answer();

-- Notices ------------------------------------------------------------------

-- The same short name find_person shows: first name and the first letter of the last.
CREATE OR REPLACE FUNCTION account_service.short_name(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT left(w[1], 40) || CASE WHEN cardinality(w) > 1 THEN ' ' || upper(left(w[cardinality(w)], 1)) || '.' ELSE '' END
    FROM (SELECT regexp_split_to_array(nullif(btrim(p.full_name), ''), '\s+') AS w FROM public.profiles p WHERE p.id = p_user) n
    WHERE w IS NOT NULL;
$$;

-- Whose address this is: the owner who proved it, or else the only person who
-- saved it. Anyone can save an address, so two claims count as nobody.
CREATE OR REPLACE FUNCTION account_service.address_owner(p_network text, p_address text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(
    (SELECT w.owner_id FROM stellar_payments.wallets w WHERE w.network = p_network AND w.source = p_address),
    (SELECT (array_agg(DISTINCT a.user_id))[1] FROM public.stellar_accounts a WHERE a.public_key = p_address HAVING count(DISTINCT a.user_id) = 1));
$$;

-- A notice must never stop a payment or a sign-in, so any problem here is only logged.
CREATE OR REPLACE FUNCTION account_service.on_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE receiver uuid := account_service.address_owner(NEW.network, NEW.destination);
BEGIN
  INSERT INTO account_service.notices (owner, kind, person)
    SELECT n.owner, n.kind, account_service.short_name(n.other)
      FROM (VALUES (receiver, 'arrived', NEW.owner_id), (NEW.owner_id, 'delivered', receiver)) n(owner, kind, other)
      WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = n.owner) AND receiver IS DISTINCT FROM NEW.owner_id
        AND NOT EXISTS (SELECT 1 FROM account_service.notices_off o WHERE o.owner = n.owner AND o.kind = n.kind);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Payment notice skipped: %', SQLSTATE;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS on_payment ON stellar_payments.attempts;
CREATE TRIGGER on_payment AFTER UPDATE OF state ON stellar_payments.attempts
  FOR EACH ROW WHEN (OLD.state = 'reserved' AND NEW.state = 'confirmed') EXECUTE FUNCTION account_service.on_payment();

CREATE OR REPLACE FUNCTION account_service.on_sign_in() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO account_service.notices (owner, kind) VALUES (NEW.user_id, 'sign_in');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Sign-in notice skipped: %', SQLSTATE;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS alprax_on_sign_in ON auth.sessions;
CREATE TRIGGER alprax_on_sign_in AFTER INSERT ON auth.sessions
  FOR EACH ROW EXECUTE FUNCTION account_service.on_sign_in();

-- The latest notices, how many are new, and what is switched off.
CREATE OR REPLACE FUNCTION public.my_notices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  RETURN jsonb_build_object(
    'unread', (SELECT count(*) FROM account_service.notices n WHERE n.owner = me AND n.read_at IS NULL),
    'off', (SELECT coalesce(jsonb_agg(o.kind ORDER BY o.kind), '[]') FROM account_service.notices_off o WHERE o.owner = me),
    'notices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'person', l.person, 'at', l.at, 'new', l.read_at IS NULL) ORDER BY l.at DESC), '[]')
      FROM (SELECT * FROM account_service.notices n WHERE n.owner = me ORDER BY n.at DESC LIMIT 30) l));
END;
$$;

-- p_until is the newest notice the person saw, so one that comes in meanwhile stays new.
CREATE OR REPLACE FUNCTION public.read_my_notices(p_until timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  UPDATE account_service.notices n SET read_at = clock_timestamp() WHERE n.owner = me AND n.read_at IS NULL AND n.at <= p_until;
END;
$$;

CREATE OR REPLACE FUNCTION public.switch_notice(p_kind text, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  IF p_on IS NULL OR p_kind IS NULL OR p_kind NOT IN ('arrived', 'delivered') THEN RAISE EXCEPTION 'Invalid notice'; END IF;
  IF p_on THEN DELETE FROM account_service.notices_off o WHERE o.owner = me AND o.kind = p_kind;
  ELSE INSERT INTO account_service.notices_off (owner, kind) VALUES (me, p_kind) ON CONFLICT DO NOTHING; END IF;
END;
$$;

-- Your data and account ----------------------------------------------------

-- Everything Alprax keeps about the caller that they may have, without keys,
-- secrets or anything about checks and alerts. Tables missing from a database are skipped.
CREATE OR REPLACE FUNCTION public.my_data() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  me uuid := person_search.signed_in_user();
  found jsonb;
  part text;
  result jsonb;
BEGIN
  SELECT jsonb_build_object('made_at', now(), 'account', jsonb_build_object('email', u.email, 'phone', u.phone, 'created_at', u.created_at,
      'last_sign_in_at', u.last_sign_in_at, 'details', u.raw_user_meta_data)) INTO result FROM auth.users u WHERE u.id = me;
  SELECT to_jsonb(p) INTO found FROM public.profiles p WHERE p.id = me;
  result := result || jsonb_build_object('profile', found,
    'username', (SELECT n.name FROM person_search.usernames n WHERE n.owner = me),
    'messages', (SELECT coalesce(jsonb_agg(to_jsonb(m) - 'owner' ORDER BY m.sent_at), '[]') FROM account_service.help_messages m WHERE m.owner = me),
    'notices', (SELECT coalesce(jsonb_agg(to_jsonb(n) - 'owner' ORDER BY n.at), '[]') FROM account_service.notices n WHERE n.owner = me),
    'notices_off', (SELECT coalesce(jsonb_agg(o.kind), '[]') FROM account_service.notices_off o WHERE o.owner = me),
    'account_closing', (SELECT to_jsonb(c) - 'owner' FROM account_service.closures c WHERE c.owner = me),
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', a.created_at, 'from', a.source, 'to', a.destination,
      'amount_stroops', a.amount_stroops::text, 'hash', a.hash, 'state', a.state) ORDER BY a.created_at), '[]') FROM stellar_payments.attempts a WHERE a.owner_id = me));
  FOREACH part IN ARRAY ARRAY['favorite_recipients', 'contacts', 'stellar_accounts', 'stellar_transactions', 'transactions', 'payment_transactions',
    'orders', 'exchanges', 'transfer_recipients', 'transfer_templates', 'payment_rules', 'rate_alerts', 'currency_alerts', 'business_profiles',
    'referral_codes', 'reward_transactions', 'chat_messages'] LOOP
    IF to_regclass(format('public.%I', part)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) - ARRAY[''user_id'', ''encrypted_secret'', ''stripe_session_id'']), ''[]'') FROM public.%I t WHERE t.user_id = $1', part)
      INTO found USING me;
    IF found <> '[]' THEN result := result || jsonb_build_object(part, found); END IF;
  END LOOP;
  RETURN result;
END;
$$;

-- When the caller asked to close their account, or null.
CREATE OR REPLACE FUNCTION public.my_account_closing() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.asked_at FROM account_service.closures c WHERE c.owner = person_search.signed_in_user();
$$;

-- Asks for it, or takes that back while it isn't done.
CREATE OR REPLACE FUNCTION public.close_my_account(p_close boolean) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  IF p_close IS NULL THEN RAISE EXCEPTION 'Invalid request'; END IF;
  IF p_close THEN INSERT INTO account_service.closures (owner) VALUES (me) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM account_service.closures c WHERE c.owner = me AND c.done_at IS NULL; END IF;
  RETURN (SELECT c.asked_at FROM account_service.closures c WHERE c.owner = me);
END;
$$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'account_service' OR (n.nspname = 'public' AND p.proname IN ('send_help_message', 'my_help_messages', 'my_notices',
      'read_my_notices', 'switch_notice', 'my_data', 'my_account_closing', 'close_my_account'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    IF f::text NOT LIKE 'account_service.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f); END IF;
  END LOOP;
END;
$$;
