-- Test euros: who opened an account, limits on sending, and the emergency stop.
--
-- 1. stellar_payments.settings holds the stop and the limits. refusal() reads it
--    on every payment, before the payment gets Alprax's signature.
-- 2. Reviewers change it with change_payment_controls(). Each change is kept.
-- 3. stellar_open_wallet records whose a new account is.
-- 4. stellar_abandon_attempt promises that a payment nobody recorded will never go.
--
-- Needs 20261227171000_payment_monitoring.sql. It does not modify or delete
-- existing rows.

CREATE TABLE stellar_payments.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  -- false stops every new payment. Payments already accepted still finish.
  payments_open boolean NOT NULL DEFAULT true,
  max_payment_cents bigint NOT NULL DEFAULT 50000 CHECK (max_payment_cents > 0),
  max_day_cents bigint NOT NULL DEFAULT 100000 CHECK (max_day_cents > 0)
);
INSERT INTO stellar_payments.settings DEFAULT VALUES;

-- Every change, with who made it and why.
CREATE TABLE stellar_payments.settings_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewer uuid NOT NULL,
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  payments_open boolean NOT NULL,
  max_payment_cents bigint NOT NULL,
  max_day_cents bigint NOT NULL
);
CREATE TRIGGER keep_settings_changes BEFORE UPDATE OR DELETE ON stellar_payments.settings_changes
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.keep_decisions();

CREATE TABLE stellar_payments.openings (
  owner_id uuid NOT NULL,
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openings_by_owner ON stellar_payments.openings (owner_id, opened_at);

ALTER TABLE stellar_payments.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.settings_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_payments.settings, stellar_payments.settings_changes, stellar_payments.openings
  FROM PUBLIC, anon, authenticated, service_role;

-- Call only after checking the wallet's own signature: it proves whose it is.
CREATE FUNCTION public.stellar_open_wallet(p_owner uuid, p_network text, p_source text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE mapped_owner uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('stellar_open_wallet:' || p_owner, 0));
  -- Each opening hands out test money, and Alprax pays for it.
  IF (SELECT count(*) FROM stellar_payments.openings WHERE owner_id = p_owner
      AND opened_at > clock_timestamp() - interval '24 hours') >= 5
  THEN RAISE EXCEPTION 'Too many openings' USING ERRCODE = 'AX001', DETAIL = 'too-many-openings'; END IF;
  INSERT INTO stellar_payments.wallets (network, source, owner_id) VALUES (p_network, p_source, p_owner)
    ON CONFLICT (network, source) DO NOTHING;
  SELECT owner_id INTO mapped_owner FROM stellar_payments.wallets WHERE network = p_network AND source = p_source;
  IF mapped_owner IS DISTINCT FROM p_owner THEN RAISE EXCEPTION 'Wallet already assigned'; END IF;
  INSERT INTO stellar_payments.openings (owner_id, source) VALUES (p_owner, p_source);
  RETURN NEXT jsonb_build_object('source', p_source);
END;
$$;

-- A browser that lost the answer to a payment asks what became of it. If the
-- payment was never recorded, this makes that final, so that a request still on
-- its way can't arrive later and pay a second time.
CREATE TABLE stellar_payments.abandoned (
  network text NOT NULL,
  hash text NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
  source text NOT NULL,
  abandoned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (network, hash, source)
);
ALTER TABLE stellar_payments.abandoned ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_payments.abandoned FROM PUBLIC, anon, authenticated, service_role;

-- True: the payment will never go. False: it is recorded, so look it up.
CREATE FUNCTION public.stellar_abandon_attempt(p_owner uuid, p_network text, p_source text, p_hash text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE recorded boolean;
BEGIN
  -- Waits for a reservation in progress, which holds this row too.
  PERFORM 1 FROM stellar_payments.wallets w
    WHERE w.owner_id = p_owner AND w.network = p_network AND w.source = p_source FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  SELECT EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.network = p_network AND a.hash = p_hash) INTO recorded;
  IF NOT recorded THEN
    INSERT INTO stellar_payments.abandoned (network, hash, source) VALUES (p_network, p_hash, p_source) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEXT jsonb_build_object('abandoned', NOT recorded);
END;
$$;

CREATE FUNCTION stellar_payments.refuse_abandoned() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM stellar_payments.abandoned b WHERE b.network = NEW.network AND b.hash = NEW.hash AND b.source = NEW.source)
  THEN RAISE EXCEPTION 'Payment refused' USING ERRCODE = 'AX001', DETAIL = 'abandoned'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER refuse_abandoned BEFORE INSERT ON stellar_payments.attempts
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.refuse_abandoned();

-- What a person has sent or is sending, over the last 24 hours.
CREATE FUNCTION stellar_payments.sent_today(p_owner uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(stellar_payments.euro_cents(a.asset, a.amount_stroops)), 0) FROM stellar_payments.attempts a
  WHERE a.owner_id = p_owner AND a.created_at > clock_timestamp() - interval '24 hours' AND a.state IN ('reserved', 'confirmed');
$$;

-- As before, with the stop first and the limits last. Without an amount it
-- answers whether the person can send at all.
CREATE OR REPLACE FUNCTION stellar_payments.refusal(p_owner uuid, p_network text, p_destination text, p_asset text, p_amount bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE s stellar_payments.settings; cents numeric := stellar_payments.euro_cents(p_asset, p_amount);
BEGIN
  SELECT * INTO STRICT s FROM stellar_payments.settings;
  IF NOT s.payments_open THEN RETURN 'stopped'; END IF;
  IF NOT identity_checks.passed(p_owner, p_network) THEN RETURN 'identity'; END IF;
  IF EXISTS (SELECT 1 FROM stellar_payments.alerts a WHERE a.owner_id = p_owner AND a.state = 'paused') THEN RETURN 'paused'; END IF;
  IF p_amount IS NULL THEN RETURN NULL; END IF;
  IF cents > s.max_payment_cents THEN RETURN 'payment-limit'; END IF;
  -- One at a time per person, so two payments at the same moment count each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('limits:' || p_owner, 0));
  IF stellar_payments.sent_today(p_owner) + cents > s.max_day_cents THEN RETURN 'day-limit'; END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.stellar_payment_limits(p_owner uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('block', stellar_payments.refusal(p_owner, 'Test SDF Network ; September 2015', NULL, NULL, NULL),
    'payment_cents', s.max_payment_cents, 'day_cents', s.max_day_cents,
    'left_cents', greatest(0, floor(s.max_day_cents - stellar_payments.sent_today(p_owner))))
  FROM stellar_payments.settings s;
$$;

-- For reviewers ------------------------------------------------------------

CREATE FUNCTION public.payment_controls() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.my_review_access() <> 'ok' THEN RAISE EXCEPTION 'Not a reviewer' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object('open', s.payments_open, 'payment_cents', s.max_payment_cents, 'day_cents', s.max_day_cents,
      'changes', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', c.at, 'by', u.email, 'note', c.note, 'open', c.payments_open,
          'payment_cents', c.max_payment_cents, 'day_cents', c.max_day_cents) ORDER BY c.id DESC), '[]')
        FROM (SELECT * FROM stellar_payments.settings_changes ORDER BY id DESC LIMIT 20) c LEFT JOIN auth.users u ON u.id = c.reviewer))
    FROM stellar_payments.settings s);
END;
$$;

CREATE FUNCTION public.change_payment_controls(p_open boolean, p_payment_cents bigint, p_day_cents bigint, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.my_review_access() <> 'ok' THEN RAISE EXCEPTION 'Not a reviewer' USING ERRCODE = '42501'; END IF;
  UPDATE stellar_payments.settings SET payments_open = p_open, max_payment_cents = p_payment_cents, max_day_cents = p_day_cents;
  INSERT INTO stellar_payments.settings_changes (reviewer, note, payments_open, max_payment_cents, max_day_cents)
    VALUES (auth.uid(), btrim(p_note), p_open, p_payment_cents, p_day_cents);
END;
$$;

REVOKE ALL ON FUNCTION public.stellar_open_wallet(uuid, text, text), public.stellar_abandon_attempt(uuid, text, text, text), stellar_payments.refuse_abandoned(),
  stellar_payments.sent_today(uuid), public.stellar_payment_limits(uuid),
  public.payment_controls(), public.change_payment_controls(boolean, bigint, bigint, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stellar_open_wallet(uuid, text, text), public.stellar_abandon_attempt(uuid, text, text, text), public.stellar_payment_limits(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.payment_controls(), public.change_payment_controls(boolean, bigint, bigint, text) TO authenticated;
