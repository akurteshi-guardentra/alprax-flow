-- Who agreed to which version of the terms, and when. The data download also gets
-- that, the sign-ins that are still open, and the results of ID checks.
--
-- What our payment checks found stays out of the download: a person must not
-- learn of an alert there.
--
-- Needs 20261226210000_identity_check_problems.sql and 20261230100000_bill_payments.sql.

CREATE TABLE account_service.agreements (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version text NOT NULL CHECK (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'), -- The day the text is from.
  agreed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner, version)
);
ALTER TABLE account_service.agreements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_service.agreements FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.agree_to_terms(p_version text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  -- A version from the future would count as agreed before it exists.
  IF p_version IS NULL OR p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_version > to_char(now() + interval '1 day', 'YYYY-MM-DD')
  THEN RAISE EXCEPTION 'Invalid version'; END IF;
  INSERT INTO account_service.agreements (owner, version) VALUES (me, p_version) ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION public.my_agreed_terms() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT g.version FROM account_service.agreements g WHERE g.owner = person_search.signed_in_user();
$$;

REVOKE ALL ON FUNCTION public.agree_to_terms(text), public.my_agreed_terms() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.agree_to_terms(text), public.my_agreed_terms() TO authenticated;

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
