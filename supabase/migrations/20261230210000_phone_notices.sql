-- Tells a person's phones and browsers when there is a new notice, also while Alprax
-- is closed.
--
-- A phone belongs to one sign-in. Signing out, on the phone or "everywhere", deletes
-- the sign-in, and the phone goes with it. What is sent has no name and no amount in
-- it, because it is shown on a locked screen.
--
-- A new notice makes the database call the function phone-notices, with a ticket that
-- works once and for this notice only. What couldn't be sent is tried again for an hour.
-- Nothing happens until phone_notices.server holds the function's address:
--   insert into phone_notices.server (url) values ('https://PROJECT.supabase.co/functions/v1/phone-notices');
--
-- Needs 20261227160000_security_watch.sql (for pg_net and pg_cron) and
-- 20261230180000_terms_and_full_download.sql, whose my_data it replaces. It does not modify or delete existing rows.

CREATE SCHEMA phone_notices;
REVOKE ALL ON SCHEMA phone_notices FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE phone_notices.server (
  only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  url text NOT NULL CHECK (url ~ '^https://[a-z0-9.-]+/[a-z0-9/-]+[a-z0-9]$')
);

CREATE TABLE phone_notices.devices (
  session uuid PRIMARY KEY REFERENCES auth.sessions(id) ON DELETE CASCADE,
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('web', 'android', 'iphone')),
  address text NOT NULL UNIQUE CHECK (length(address) <= 1000),
  key text, -- The browser's own, so that only it can read what we send.
  secret text,
  language text NOT NULL CHECK (language IN ('en', 'de', 'sq')),
  since timestamptz NOT NULL DEFAULT clock_timestamp(), -- When it got this address.
  -- The server sends to this address, so a browser's must be at a known push service.
  CHECK (CASE channel
    WHEN 'web' THEN address ~ '^https://(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[!-~]+$'
      AND key IS NOT NULL AND key ~ '^[A-Za-z0-9_-]{87}$' AND secret IS NOT NULL AND secret ~ '^[A-Za-z0-9_-]{22}$'
    WHEN 'android' THEN length(address) >= 20 AND address ~ '^[A-Za-z0-9_:-]+$' AND key IS NULL AND secret IS NULL
    ELSE address ~ '^[0-9a-f]{64,200}$' AND key IS NULL AND secret IS NULL END)
);
CREATE INDEX devices_owner ON phone_notices.devices (owner, since DESC);

CREATE TABLE phone_notices.waiting (
  notice uuid PRIMARY KEY REFERENCES account_service.notices(id) ON DELETE CASCADE,
  sessions uuid[], -- The phones still to tell. Null means all of them.
  ticket bytea, -- Only its fingerprint.
  ticket_until timestamptz,
  since timestamptz NOT NULL DEFAULT clock_timestamp(),
  times integer NOT NULL DEFAULT 0,
  again_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX waiting_again ON phone_notices.waiting (again_at);

ALTER TABLE phone_notices.server ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_notices.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_notices.waiting ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA phone_notices FROM PUBLIC, anon, authenticated, service_role;

-- A person's phones ----------------------------------------------------------

-- Keeps the caller's phone for this sign-in. With p_known_only it renews one that is
-- there already, for a changed address or language, and answers false if there is none.
CREATE FUNCTION public.set_phone_notices(p_channel text, p_address text, p_key text, p_secret text, p_language text, p_known_only boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user(); here uuid := (auth.jwt() ->> 'session_id')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = here AND s.user_id = me) THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_known_only, false) AND NOT EXISTS (SELECT 1 FROM phone_notices.devices d WHERE d.session = here) THEN RETURN false; END IF;
  -- Whoever is signed in on a phone now is the only one it tells.
  DELETE FROM phone_notices.devices d WHERE d.address = p_address AND d.session <> here;
  INSERT INTO phone_notices.devices AS d (session, owner, channel, address, key, secret, language)
    VALUES (here, me, p_channel, p_address, p_key, p_secret, p_language)
    ON CONFLICT (session) DO UPDATE SET channel = EXCLUDED.channel, address = EXCLUDED.address, key = EXCLUDED.key, secret = EXCLUDED.secret, language = EXCLUDED.language,
      since = CASE WHEN d.address = EXCLUDED.address THEN d.since ELSE EXCLUDED.since END;
  RETURN true;
END;
$$;

CREATE FUNCTION public.stop_phone_notices() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  DELETE FROM phone_notices.devices d WHERE d.owner = me AND d.session = (auth.jwt() ->> 'session_id')::uuid;
END;
$$;

-- Sending --------------------------------------------------------------------

CREATE FUNCTION phone_notices.ask(p_notice uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE address text; fresh text := gen_random_uuid()::text || gen_random_uuid()::text;
BEGIN
  SELECT s.url INTO address FROM phone_notices.server s;
  IF address IS NULL THEN RETURN; END IF;
  -- Again after 1, 2, 4 minutes and so on.
  UPDATE phone_notices.waiting w SET ticket = sha256(convert_to(fresh, 'UTF8')), ticket_until = clock_timestamp() + interval '1 minute',
    times = w.times + 1, again_at = clock_timestamp() + 2 ^ least(w.times, 6) * interval '1 minute' WHERE w.notice = p_notice;
  PERFORM net.http_post(url := address || '/send', body := jsonb_build_object('ticket', fresh), timeout_milliseconds := 30000);
END;
$$;

-- "Your money arrived at the other person" comes seconds after sending it, so it stays inside the app.
-- A problem here must never stop a payment or a sign-in, so it is only logged.
CREATE FUNCTION phone_notices.on_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM phone_notices.server) AND EXISTS (SELECT 1 FROM phone_notices.devices d WHERE d.owner = NEW.owner) THEN
    INSERT INTO phone_notices.waiting (notice) VALUES (NEW.id);
    PERFORM phone_notices.ask(NEW.id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phone notice skipped: %', SQLSTATE;
  RETURN NULL;
END;
$$;
CREATE TRIGGER on_notice AFTER INSERT ON account_service.notices
  FOR EACH ROW WHEN (NEW.kind <> 'delivered') EXECUTE FUNCTION phone_notices.on_notice();

-- Every minute. Old news helps nobody, so after an hour it stays in the app only.
CREATE FUNCTION phone_notices.go_on() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE late uuid;
BEGIN
  DELETE FROM phone_notices.waiting w WHERE w.since < clock_timestamp() - interval '1 hour';
  FOR late IN SELECT w.notice FROM phone_notices.waiting w WHERE w.again_at <= clock_timestamp() ORDER BY w.again_at LIMIT 100 LOOP
    PERFORM phone_notices.ask(late);
  END LOOP;
END;
$$;

-- For the function phone-notices: takes the ticket, and answers with the notice and
-- the phones to tell. Null for an unknown ticket. No name and no person's id.
CREATE FUNCTION public.phone_notice_take(p_ticket text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE w phone_notices.waiting; n account_service.notices;
BEGIN
  UPDATE phone_notices.waiting x SET ticket = NULL, ticket_until = NULL
    WHERE x.ticket = sha256(convert_to(p_ticket, 'UTF8')) AND x.ticket_until > clock_timestamp() RETURNING x.* INTO w;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO n FROM account_service.notices x WHERE x.id = w.notice;
  RETURN jsonb_build_object('id', n.id, 'kind', n.kind, 'devices', (
    SELECT coalesce(jsonb_agg(to_jsonb(d) - ARRAY['owner', 'since']), '[]') FROM (
      SELECT * FROM phone_notices.devices d WHERE d.owner = n.owner AND n.read_at IS NULL -- Seen in the app meanwhile: nothing to tell.
        AND (w.sessions IS NULL OR d.session = ANY (w.sessions)) ORDER BY d.since DESC LIMIT 20) d));
END;
$$;

-- What became of it: p_again are the phones to try again, p_gone the addresses that no longer exist.
-- Google sometimes doesn't know a new address in its first seconds, so one is only gone after ten minutes.
CREATE FUNCTION public.phone_notice_done(p_notice uuid, p_again uuid[], p_gone text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  p_again := p_again || ARRAY(SELECT d.session FROM phone_notices.devices d WHERE d.address = ANY (p_gone) AND d.since > clock_timestamp() - interval '10 minutes');
  DELETE FROM phone_notices.devices d WHERE d.address = ANY (p_gone) AND NOT d.session = ANY (p_again);
  IF cardinality(p_again) > 0 THEN UPDATE phone_notices.waiting w SET sessions = p_again WHERE w.notice = p_notice;
  ELSE DELETE FROM phone_notices.waiting w WHERE w.notice = p_notice; END IF;
END;
$$;

-- As before, with the person's phones.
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
    'phones', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', d.channel, 'language', d.language, 'since', d.since) ORDER BY d.since), '[]') FROM phone_notices.devices d WHERE d.owner = me),
    'account_closing', (SELECT to_jsonb(c) - 'owner' FROM account_service.closures c WHERE c.owner = me),
    'bills', (SELECT coalesce(jsonb_agg(to_jsonb(b) - ARRAY['owner', 'refund_envelope'] ORDER BY b.quoted_at), '[]') FROM bills.payments b WHERE b.owner = me),
    'saved_bills', (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'owner' ORDER BY s.name), '[]') FROM bills.saved s WHERE s.owner = me),
    'bill_countries', (SELECT coalesce(jsonb_agg(f.country), '[]') FROM bills.family_countries f WHERE f.owner = me AND f.wanted),
    'terms', (SELECT coalesce(jsonb_agg(to_jsonb(g) - 'owner' ORDER BY g.agreed_at), '[]') FROM account_service.agreements g WHERE g.owner = me),
    'sign_ins', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', s.created_at, 'internet_address', host(s.ip), 'device', s.user_agent) ORDER BY s.created_at), '[]')
      FROM auth.sessions s WHERE s.user_id = me),
    'id_checks', (SELECT coalesce(jsonb_agg(jsonb_build_object('started_at', c.started_at, 'result_at', c.result_at, 'state', c.state,
      'problems', (SELECT coalesce(jsonb_agg(p.part ORDER BY p.part), '[]') FROM identity_checks.problems p WHERE p.session_id = c.session_id)) ORDER BY c.started_at), '[]')
      FROM identity_checks.sessions c WHERE c.owner = me),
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

REVOKE ALL ON FUNCTION phone_notices.ask(uuid), phone_notices.on_notice(), phone_notices.go_on(),
  public.set_phone_notices(text, text, text, text, text, boolean), public.stop_phone_notices(),
  public.phone_notice_take(text), public.phone_notice_done(uuid, uuid[], text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_phone_notices(text, text, text, text, text, boolean), public.stop_phone_notices() TO authenticated;
GRANT EXECUTE ON FUNCTION public.phone_notice_take(text), public.phone_notice_done(uuid, uuid[], text[]) TO service_role;

SELECT cron.schedule('phone-notices', '* * * * *', 'SELECT phone_notices.go_on()');
