-- Test euros: who opened an account, limits on sending, and the emergency stop.
-- Like all of stellar_payments, only the payment server can reach any of this.

CREATE TABLE stellar_payments.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  -- false stops every new payment. Payments already accepted still finish.
  payments_open boolean NOT NULL DEFAULT true,
  max_payment_cents bigint NOT NULL DEFAULT 50000 CHECK (max_payment_cents > 0),
  max_day_cents bigint NOT NULL DEFAULT 100000 CHECK (max_day_cents > 0)
);
INSERT INTO stellar_payments.settings DEFAULT VALUES;

CREATE TABLE stellar_payments.settings_history (
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_by text NOT NULL DEFAULT session_user,
  settings jsonb NOT NULL
);
CREATE FUNCTION stellar_payments.keep_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO stellar_payments.settings_history (settings) VALUES (to_jsonb(NEW) - 'only_row');
  RETURN NEW;
END;
$$;
CREATE TRIGGER keep_settings AFTER UPDATE ON stellar_payments.settings
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.keep_settings();

CREATE TABLE stellar_payments.openings (
  owner_id uuid NOT NULL,
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openings_by_owner ON stellar_payments.openings (owner_id, opened_at);

ALTER TABLE stellar_payments.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.settings_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_payments.settings, stellar_payments.settings_history, stellar_payments.openings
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
