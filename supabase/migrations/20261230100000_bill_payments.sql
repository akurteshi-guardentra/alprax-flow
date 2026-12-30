-- Paying bills with test euros, country by country.
--
-- 1. A country's bills are shown only to people who live there or added it as a
--    family country, and only once Alprax has opened it in bills.countries. Every
--    country starts closed. visible() decides, also at the moment of paying.
-- 2. The companies are made up. No real company is connected.
-- 3. A bill is first looked up (state 'quote'), then paid to Alprax through
--    stellar_reserve_attempt. So the ID check, the limits, the emergency stop and
--    the payment watch hold for bills too.
-- 4. A bill counts as paid only after the company said so. If it refuses, the
--    money goes back once: the refund is saved before it is sent.
-- 5. Customer codes are private. They never go on the public ledger.
--
-- Needs 20261227150000_messages_notices_and_account.sql and
-- 20261227200000_euro_payments.sql. It does not modify or delete existing rows.

CREATE SCHEMA bills;
REVOKE ALL ON SCHEMA bills FROM PUBLIC, anon, authenticated;

CREATE TABLE bills.countries (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name text NOT NULL,
  open boolean NOT NULL DEFAULT false
);
INSERT INTO bills.countries (code, name) VALUES ('XK', 'Kosovo'), ('AL', 'Albania'), ('MK', 'North Macedonia');

CREATE TABLE bills.companies (
  id text PRIMARY KEY CHECK (id ~ '^[a-z]{2}-[a-z-]{2,30}$'),
  country text NOT NULL REFERENCES bills.countries(code),
  kind text NOT NULL CHECK (kind IN ('electricity', 'water', 'rubbish', 'internet')),
  place smallint NOT NULL
);
INSERT INTO bills.companies (id, country, kind, place) VALUES
  ('xk-test-electricity', 'XK', 'electricity', 1), ('xk-test-water', 'XK', 'water', 2),
  ('xk-test-rubbish', 'XK', 'rubbish', 3), ('xk-test-internet', 'XK', 'internet', 4);

-- Countries where someone pays bills for their family. wanted = false: they were asked and said no.
CREATE TABLE bills.family_countries (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  country text NOT NULL REFERENCES bills.countries(code),
  wanted boolean NOT NULL,
  PRIMARY KEY (owner, country)
);

CREATE TABLE bills.saved (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company text NOT NULL REFERENCES bills.companies(id),
  code text NOT NULL CHECK (code ~ '^[A-Z]{0,3}[0-9]{4,10}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  UNIQUE (owner, company, code)
);

-- A look-up shows whose bill it is, so each person has only a few a day.
CREATE TABLE bills.look_ups (
  owner uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX look_ups_owner ON bills.look_ups (owner, at);

CREATE TABLE bills.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL,
  company text NOT NULL REFERENCES bills.companies(id),
  code text NOT NULL CHECK (code ~ '^[A-Z]{0,3}[0-9]{4,10}$'),
  holder text NOT NULL CHECK (length(holder) BETWEEN 1 AND 60), -- A short name, like "Arta B."
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  due date NOT NULL,
  cents bigint NOT NULL CHECK (cents > 0),
  quoted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- quote: looked up. paying: sent, or being sent. paid: Alprax has the money and
  -- waits for the company. confirmed: the company has it. refused: the money must go
  -- back. returned: it is back.
  state text NOT NULL DEFAULT 'quote' CHECK (state IN ('quote', 'paying', 'paid', 'confirmed', 'refused', 'returned')),
  source text,
  hash text UNIQUE,
  paid_at timestamptz,
  receipt text CHECK (length(receipt) <= 60),
  refund_hash text,
  refund_envelope text,
  refund_max_time bigint,
  returned_at timestamptz,
  CHECK ((state = 'quote') = (hash IS NULL)),
  CHECK (state IN ('quote', 'paying') OR paid_at IS NOT NULL),
  CHECK (state <> 'returned' OR (refund_hash IS NOT NULL AND returned_at IS NOT NULL))
);
CREATE INDEX payments_owner ON bills.payments (owner, quoted_at DESC);
CREATE INDEX payments_bill ON bills.payments (company, code, period);

ALTER TABLE bills.countries ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.family_countries ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.saved ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.look_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA bills FROM PUBLIC, anon, authenticated, service_role;

-- Who sees what --------------------------------------------------------------

-- Profiles hold a country's code or its English name.
CREATE FUNCTION bills.lives_in(p_owner uuid, p_country text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p JOIN bills.countries c ON c.code = p_country
    WHERE p.id = p_owner AND upper(btrim(p.country)) IN (c.code, upper(c.name)));
$$;

CREATE FUNCTION bills.visible(p_owner uuid, p_country text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM bills.countries c WHERE c.code = p_country AND c.open)
    AND (bills.lives_in(p_owner, p_country)
      OR EXISTS (SELECT 1 FROM bills.family_countries f WHERE f.owner = p_owner AND f.country = p_country AND f.wanted));
$$;

-- Already paid, or on its way to being paid, by anyone.
CREATE FUNCTION bills.taken(p_company text, p_code text, p_period text, p_except uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM bills.payments b WHERE b.company = p_company AND b.code = p_code AND b.period = p_period
    AND b.id IS DISTINCT FROM p_except
    AND (b.state IN ('paid', 'confirmed') OR (b.state = 'paying' AND EXISTS (SELECT 1 FROM stellar_payments.attempts a
      WHERE a.network = 'Test SDF Network ; September 2015' AND a.hash = b.hash AND a.state IN ('reserved', 'confirmed')))));
$$;

-- Everything the app shows about bills. Countries that are closed don't appear at all.
CREATE FUNCTION public.my_bills() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  RETURN jsonb_build_object(
    'countries', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'home', bills.lives_in(me, c.code), 'shown', bills.visible(me, c.code),
        -- Worth asking: they sent money there twice or more lately, and never answered.
        'ask', NOT bills.visible(me, c.code) AND NOT EXISTS (SELECT 1 FROM bills.family_countries f WHERE f.owner = me AND f.country = c.code)
          AND (SELECT count(*) >= 2 FROM stellar_payments.attempts a JOIN stellar_payments.wallets w ON w.network = a.network AND w.source = a.destination
            WHERE a.owner_id = me AND a.state = 'confirmed' AND a.created_at > now() - interval '90 days' AND bills.lives_in(w.owner_id, c.code))) ORDER BY c.code), '[]')
      FROM bills.countries c WHERE c.open),
    'companies', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'country', c.country, 'kind', c.kind) ORDER BY c.country, c.place), '[]')
      FROM bills.companies c WHERE bills.visible(me, c.country)),
    'saved', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'company', s.company, 'code', s.code, 'name', s.name,
        'done', EXISTS (SELECT 1 FROM bills.payments b WHERE b.owner = me AND b.company = s.company AND b.code = s.code
          AND b.state IN ('paid', 'confirmed') AND b.paid_at >= date_trunc('month', now()))) ORDER BY s.name), '[]')
      FROM bills.saved s JOIN bills.companies c ON c.id = s.company WHERE s.owner = me AND bills.visible(me, c.country)),
    -- Shown for good, also after a country is switched off: it was the person's money.
    'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'company', l.company, 'kind', l.kind, 'country', l.country, 'code', l.code,
        'name', l.name, 'holder', l.holder, 'period', l.period, 'cents', l.cents, 'state', l.state, 'at', coalesce(l.paid_at, l.quoted_at),
        'hash', l.hash, 'receipt', l.receipt, 'refund_hash', CASE l.state WHEN 'returned' THEN l.refund_hash END) ORDER BY l.quoted_at DESC), '[]')
      FROM (SELECT b.*, c.kind, c.country, s.name FROM bills.payments b JOIN bills.companies c ON c.id = b.company
          LEFT JOIN bills.saved s ON s.owner = me AND s.company = b.company AND s.code = b.code
        WHERE b.owner = me AND b.state <> 'quote' AND NOT (b.state = 'paying' AND EXISTS (SELECT 1 FROM stellar_payments.attempts a
          WHERE a.network = 'Test SDF Network ; September 2015' AND a.hash = b.hash AND a.state IN ('failed', 'expired')))
        ORDER BY b.quoted_at DESC LIMIT 200) l));
END;
$$;

CREATE FUNCTION public.set_bill_country(p_country text, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  IF p_on IS NULL OR NOT EXISTS (SELECT 1 FROM bills.countries c WHERE c.code = p_country AND c.open)
  THEN RAISE EXCEPTION 'Invalid country'; END IF;
  INSERT INTO bills.family_countries (owner, country, wanted) VALUES (me, p_country, p_on)
    ON CONFLICT (owner, country) DO UPDATE SET wanted = p_on;
END;
$$;

-- Keeps the customer code of a bill the caller has looked up, under a name of their own.
CREATE FUNCTION public.save_bill(p_bill uuid, p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('save_bill:' || me::text, 0));
  IF (SELECT count(*) FROM bills.saved s WHERE s.owner = me) >= 30 THEN RAISE EXCEPTION 'Too many saved bills'; END IF;
  INSERT INTO bills.saved (owner, company, code, name)
    SELECT me, b.company, b.code, btrim(p_name) FROM bills.payments b WHERE b.id = p_bill AND b.owner = me
    ON CONFLICT (owner, company, code) DO UPDATE SET name = excluded.name;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown bill'; END IF;
END;
$$;

CREATE FUNCTION public.forget_bill(p_saved uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  DELETE FROM bills.saved s WHERE s.id = p_saved AND s.owner = person_search.signed_in_user();
$$;

-- For the payment server only --------------------------------------------------

CREATE FUNCTION bills.refuse(p_reason text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Bill refused' USING ERRCODE = 'AX001', DETAIL = p_reason; END;
$$;

-- Asks for permission to look up a bill, and counts it.
CREATE FUNCTION public.stellar_look_up_bill(p_owner uuid, p_company text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bills.companies c WHERE c.id = p_company AND bills.visible(p_owner, c.country))
  THEN PERFORM bills.refuse('not-here'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('look_up_bill:' || p_owner, 0));
  DELETE FROM bills.look_ups l WHERE l.owner = p_owner AND l.at < clock_timestamp() - interval '24 hours';
  -- What was looked up and never paid isn't kept.
  DELETE FROM bills.payments b WHERE b.owner = p_owner AND b.state = 'quote' AND b.quoted_at < clock_timestamp() - interval '24 hours';
  IF (SELECT count(*) FROM bills.look_ups l WHERE l.owner = p_owner) >= 30 THEN PERFORM bills.refuse('too-many'); END IF;
  INSERT INTO bills.look_ups (owner) VALUES (p_owner);
  RETURN NEXT jsonb_build_object('company', p_company);
END;
$$;

CREATE FUNCTION public.stellar_save_bill(p_owner uuid, p_company text, p_code text, p_holder text, p_period text, p_due date, p_cents bigint) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b bills.payments;
BEGIN
  IF bills.taken(p_company, p_code, p_period, NULL) THEN PERFORM bills.refuse('already-paid'); END IF;
  INSERT INTO bills.payments (owner, company, code, holder, period, due, cents)
    VALUES (p_owner, p_company, p_code, p_holder, p_period, p_due, p_cents) RETURNING * INTO b;
  RETURN NEXT to_jsonb(b);
END;
$$;

CREATE FUNCTION public.stellar_read_bill(p_owner uuid, p_bill uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT to_jsonb(b) FROM bills.payments b WHERE b.id = p_bill AND b.owner = p_owner;
$$;

-- Records a bill's payment. Everything stellar_reserve_attempt refuses is refused here too.
CREATE FUNCTION public.stellar_reserve_bill(p_owner uuid, p_bill uuid, p_network text, p_source text, p_destination text,
  p_hash text, p_amount bigint, p_fee bigint, p_sequence bigint, p_max_time bigint, p_asset text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b bills.payments; attempt uuid; before text;
BEGIN
  SELECT * INTO b FROM bills.payments x WHERE x.id = p_bill AND x.owner = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown bill'; END IF;
  IF p_amount IS DISTINCT FROM b.cents * 100000 THEN RAISE EXCEPTION 'Wrong amount'; END IF;
  IF b.hash IS DISTINCT FROM p_hash THEN
    IF b.state NOT IN ('quote', 'paying') THEN PERFORM bills.refuse('already-paid'); END IF;
    IF b.state = 'paying' THEN
      SELECT a.state INTO before FROM stellar_payments.attempts a WHERE a.network = p_network AND a.hash = b.hash;
      IF before = 'reserved' THEN PERFORM bills.refuse('waiting'); END IF;
      -- Only a payment that is known never to arrive makes room for another.
      IF before IS NULL OR before NOT IN ('failed', 'expired') THEN PERFORM bills.refuse('already-paid'); END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bills.companies c WHERE c.id = b.company AND bills.visible(p_owner, c.country))
    THEN PERFORM bills.refuse('not-here'); END IF;
    IF b.quoted_at < clock_timestamp() - interval '15 minutes' THEN PERFORM bills.refuse('too-old'); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('bill:' || b.company || ':' || b.code || ':' || b.period, 0));
    IF bills.taken(b.company, b.code, b.period, b.id) THEN PERFORM bills.refuse('already-paid'); END IF;
  END IF;
  SELECT r.attempt_id INTO attempt FROM public.stellar_reserve_attempt(p_owner, p_network, p_source, p_destination,
    p_hash, p_amount, p_fee, p_sequence, p_max_time, p_asset) r;
  -- It may answer with another payment of this person that is still open. Then this bill stays unpaid.
  UPDATE bills.payments x SET state = 'paying', hash = p_hash, source = p_source
    WHERE x.id = b.id AND x.hash IS DISTINCT FROM p_hash
      AND EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.id = attempt AND a.hash = p_hash);
  RETURN NEXT jsonb_build_object('attempt_id', attempt);
END;
$$;

-- Records what the company said. 'paid' means that it hasn't decided yet.
CREATE FUNCTION public.stellar_settle_bill(p_owner uuid, p_bill uuid, p_state text, p_receipt text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b bills.payments;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('paid', 'confirmed', 'refused') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
  SELECT * INTO b FROM bills.payments x WHERE x.id = p_bill AND x.owner = p_owner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown bill'; END IF;
  IF b.state IN ('paying', 'paid') AND b.state <> p_state THEN
    IF NOT EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.network = 'Test SDF Network ; September 2015' AND a.hash = b.hash AND a.owner_id = p_owner AND a.state = 'confirmed')
    THEN RAISE EXCEPTION 'Money has not arrived'; END IF;
    UPDATE bills.payments x SET state = p_state, receipt = p_receipt, paid_at = coalesce(x.paid_at, clock_timestamp())
      WHERE x.id = b.id RETURNING * INTO b;
    IF p_state = 'confirmed' THEN PERFORM bills.tell(b, 'bill_paid'); END IF;
  END IF;
  RETURN NEXT to_jsonb(b);
END;
$$;

-- Saves a refund before it is sent, and answers with the one that counts. A new one
-- replaces an earlier one only when the caller proved that p_expired can't arrive.
CREATE FUNCTION public.stellar_refund_bill(p_owner uuid, p_bill uuid, p_expired text, p_hash text, p_envelope text, p_max_time bigint) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE bills.payments x SET refund_hash = p_hash, refund_envelope = p_envelope, refund_max_time = p_max_time
    WHERE x.id = p_bill AND x.owner = p_owner AND x.state = 'refused' AND x.refund_hash IS NOT DISTINCT FROM nullif(p_expired, '');
  RETURN QUERY SELECT * FROM public.stellar_read_bill(p_owner, p_bill);
END;
$$;

CREATE FUNCTION public.stellar_bill_returned(p_owner uuid, p_bill uuid, p_hash text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b bills.payments;
BEGIN
  UPDATE bills.payments x SET state = 'returned', returned_at = clock_timestamp()
    WHERE x.id = p_bill AND x.owner = p_owner AND x.state = 'refused' AND x.refund_hash = p_hash RETURNING * INTO b;
  IF FOUND THEN PERFORM bills.tell(b, 'bill_returned'); END IF;
  RETURN NEXT jsonb_build_object('returned', EXISTS (SELECT 1 FROM bills.payments x WHERE x.id = p_bill AND x.owner = p_owner AND x.state = 'returned'));
END;
$$;

-- Notices and own data ----------------------------------------------------------

ALTER TABLE account_service.notices DROP CONSTRAINT notices_kind_check;
ALTER TABLE account_service.notices ADD CONSTRAINT notices_kind_check
  CHECK (kind IN ('arrived', 'delivered', 'sign_in', 'answer', 'bill_paid', 'bill_returned'));

-- 'person' holds the name the bill was saved under, if any. Must never stop a bill.
CREATE FUNCTION bills.tell(b bills.payments, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO account_service.notices (owner, kind, person)
    SELECT u.id, p_kind, (SELECT s.name FROM bills.saved s WHERE s.owner = b.owner AND s.company = b.company AND s.code = b.code)
      FROM auth.users u WHERE u.id = b.owner
        AND NOT (p_kind = 'bill_paid' AND EXISTS (SELECT 1 FROM account_service.notices_off o WHERE o.owner = b.owner AND o.kind = 'delivered'));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Bill notice skipped: %', SQLSTATE;
END;
$$;

-- As before, but silent about bills.
CREATE OR REPLACE FUNCTION account_service.on_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE receiver uuid := account_service.address_owner(NEW.network, NEW.destination);
BEGIN
  -- Money paid to Alprax itself is a bill, and bills have notices of their own.
  IF NEW.asset = 'EUR:' || NEW.destination THEN RETURN NULL; END IF;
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

-- As before, with the person's bills.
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

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'bills' OR (n.nspname = 'public' AND p.proname IN ('my_bills', 'set_bill_country', 'save_bill', 'forget_bill',
      'stellar_look_up_bill', 'stellar_save_bill', 'stellar_read_bill', 'stellar_reserve_bill', 'stellar_settle_bill', 'stellar_refund_bill', 'stellar_bill_returned'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    IF f::text LIKE 'stellar\_%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    ELSIF f::text NOT LIKE 'bills.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f); END IF;
  END LOOP;
END;
$$;
