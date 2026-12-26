-- Server side of Stellar testnet payments: wallet ownership and payment attempts.
--
-- Tables live in a private schema with no browser access. The stellar_* functions
-- are the only way in, and only service_role (the stellar-payments Edge Function)
-- can call them. Every p_owner must come from a verified session, and every
-- outcome from the ledger, never from a request body.

CREATE SCHEMA IF NOT EXISTS stellar_payments;
REVOKE ALL ON SCHEMA stellar_payments FROM PUBLIC, anon, authenticated;

CREATE TABLE stellar_payments.wallets (
  network text NOT NULL CHECK (network = 'Test SDF Network ; September 2015'),
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  owner_id uuid NOT NULL,
  PRIMARY KEY (network, source)
);

CREATE TABLE stellar_payments.wallet_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  network text NOT NULL CHECK (network = 'Test SDF Network ; September 2015'),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '180 seconds')
);

CREATE TABLE stellar_payments.attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  network text NOT NULL CHECK (network = 'Test SDF Network ; September 2015'),
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  destination text NOT NULL CHECK (destination ~ '^G[A-Z2-7]{55}$'),
  hash text NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
  amount_stroops bigint NOT NULL CHECK (amount_stroops > 0),
  max_fee_stroops bigint NOT NULL CHECK (max_fee_stroops BETWEEN 1 AND 4294967295),
  source_sequence bigint NOT NULL CHECK (source_sequence > 0),
  max_time bigint NOT NULL CHECK (max_time > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- expired: a ledger closed after max_time and the payment was never applied.
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'confirmed', 'failed', 'expired')),
  -- The ledger that holds the payment or, for expired, proves it can't happen.
  ledger integer CHECK (ledger > 0),
  UNIQUE (network, hash),
  CHECK ((state = 'reserved') = (ledger IS NULL))
);
-- One open payment per wallet, whoever claims to own it.
CREATE UNIQUE INDEX attempts_one_open_per_wallet ON stellar_payments.attempts (network, source) WHERE state = 'reserved';

ALTER TABLE stellar_payments.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.wallet_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA stellar_payments FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION stellar_payments.preserve_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Attempts must be retained'; END IF;
  IF ROW(NEW.id, NEW.owner_id, NEW.network, NEW.source, NEW.destination, NEW.hash, NEW.amount_stroops,
      NEW.max_fee_stroops, NEW.source_sequence, NEW.max_time, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id, OLD.owner_id, OLD.network, OLD.source, OLD.destination, OLD.hash, OLD.amount_stroops,
      OLD.max_fee_stroops, OLD.source_sequence, OLD.max_time, OLD.created_at)
  THEN RAISE EXCEPTION 'Attempt identity is immutable'; END IF;
  IF OLD.state <> 'reserved' AND ROW(NEW.state, NEW.ledger) IS DISTINCT FROM ROW(OLD.state, OLD.ledger)
  THEN RAISE EXCEPTION 'Terminal outcome is immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_attempt BEFORE UPDATE OR DELETE ON stellar_payments.attempts
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.preserve_attempt();

-- Large integers leave as text: a Stellar sequence number is too big for a JSON
-- number to hold exactly.
CREATE FUNCTION stellar_payments.attempt_json(a stellar_payments.attempts) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('id', a.id, 'owner_id', a.owner_id, 'network', a.network, 'source', a.source,
    'destination', a.destination, 'hash', a.hash, 'amount_stroops', a.amount_stroops::text,
    'max_fee_stroops', a.max_fee_stroops::text, 'source_sequence', a.source_sequence::text,
    'max_time', a.max_time::text, 'state', a.state, 'ledger', a.ledger);
$$;

-- Wallet ownership ---------------------------------------------------------

CREATE FUNCTION public.stellar_issue_wallet_challenge(p_owner uuid, p_source text, p_hash text, p_expires timestamptz)
RETURNS SETOF stellar_payments.wallet_challenges
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE now_at timestamptz := clock_timestamp();
BEGIN
  IF p_expires IS NULL OR p_expires <= now_at OR p_expires > now_at + interval '180 seconds'
  THEN RAISE EXCEPTION 'Invalid challenge expiry'; END IF;
  RETURN QUERY INSERT INTO stellar_payments.wallet_challenges (owner_id, source, network, hash, issued_at, expires_at)
    VALUES (p_owner, p_source, 'Test SDF Network ; September 2015', p_hash, now_at, p_expires) RETURNING *;
END;
$$;

CREATE FUNCTION public.stellar_read_wallet_challenge(p_owner uuid, p_id uuid, p_source text)
RETURNS SETOF stellar_payments.wallet_challenges
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT * FROM stellar_payments.wallet_challenges
  WHERE owner_id = p_owner AND id = p_id AND source = p_source AND consumed_at IS NULL AND expires_at > clock_timestamp();
$$;

-- Call only after verifying the signed challenge. Records who owns the wallet.
CREATE FUNCTION public.stellar_consume_wallet_challenge(p_owner uuid, p_id uuid, p_source text, p_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c stellar_payments.wallet_challenges; mapped_owner uuid;
BEGIN
  SELECT * INTO c FROM stellar_payments.wallet_challenges
    WHERE id = p_id AND owner_id = p_owner AND source = p_source AND hash = p_hash FOR UPDATE;
  IF NOT FOUND OR c.consumed_at IS NOT NULL OR c.expires_at <= clock_timestamp()
  THEN RAISE EXCEPTION 'Challenge unavailable'; END IF;
  INSERT INTO stellar_payments.wallets (network, source, owner_id) VALUES (c.network, c.source, c.owner_id)
    ON CONFLICT (network, source) DO NOTHING;
  SELECT owner_id INTO mapped_owner FROM stellar_payments.wallets
    WHERE network = c.network AND source = c.source FOR UPDATE;
  IF mapped_owner IS DISTINCT FROM c.owner_id THEN RAISE EXCEPTION 'Wallet already assigned'; END IF;
  -- Waiting for the wallet lock may outlive the challenge.
  IF c.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Challenge expired'; END IF;
  UPDATE stellar_payments.wallet_challenges SET consumed_at = clock_timestamp() WHERE id = c.id;
  RETURN true;
END;
$$;

CREATE FUNCTION public.stellar_resolve_wallet(p_owner uuid, p_network text, p_source text)
RETURNS TABLE (owner_id uuid, network text, source text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT w.owner_id, w.network, w.source FROM stellar_payments.wallets w
  WHERE w.owner_id = p_owner AND w.network = p_network AND w.source = p_source;
$$;

-- Payment attempts ---------------------------------------------------------

CREATE FUNCTION public.stellar_reserve_attempt(p_owner uuid, p_network text, p_source text, p_destination text,
  p_hash text, p_amount bigint, p_fee bigint, p_sequence bigint, p_max_time bigint)
RETURNS TABLE (attempt_id uuid, newly_reserved boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE inserted uuid; existing stellar_payments.attempts;
BEGIN
  PERFORM 1 FROM stellar_payments.wallets w
    WHERE w.owner_id = p_owner AND w.network = p_network AND w.source = p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  INSERT INTO stellar_payments.attempts
      (owner_id, network, source, destination, hash, amount_stroops, max_fee_stroops, source_sequence, max_time)
    VALUES (p_owner, p_network, p_source, p_destination, p_hash, p_amount, p_fee, p_sequence, p_max_time)
    ON CONFLICT DO NOTHING RETURNING id INTO inserted;
  IF inserted IS NOT NULL THEN RETURN QUERY SELECT inserted, true; RETURN; END IF;
  -- A repeated hash must describe the same payment.
  SELECT * INTO existing FROM stellar_payments.attempts a WHERE a.network = p_network AND a.hash = p_hash;
  IF FOUND THEN
    IF ROW(existing.owner_id, existing.source, existing.destination, existing.amount_stroops,
        existing.max_fee_stroops, existing.source_sequence, existing.max_time)
      IS DISTINCT FROM ROW(p_owner, p_source, p_destination, p_amount, p_fee, p_sequence, p_max_time)
    THEN RAISE EXCEPTION 'Attempt identity conflict'; END IF;
  ELSE
    SELECT * INTO existing FROM stellar_payments.attempts a
      WHERE a.network = p_network AND a.source = p_source AND a.state = 'reserved';
    IF NOT FOUND OR existing.owner_id IS DISTINCT FROM p_owner
    THEN RAISE EXCEPTION 'Reservation requires reconciliation'; END IF;
  END IF;
  RETURN QUERY SELECT existing.id, false; -- An existing attempt never allows a new send.
END;
$$;

CREATE FUNCTION public.stellar_read_attempt(p_owner uuid, p_id uuid) RETURNS SETOF jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT stellar_payments.attempt_json(a) FROM stellar_payments.attempts a
  JOIN stellar_payments.wallets w ON w.network = a.network AND w.source = a.source AND w.owner_id = a.owner_id
  WHERE a.owner_id = p_owner AND a.id = p_id;
$$;

CREATE FUNCTION public.stellar_read_attempt_by_hash(p_owner uuid, p_network text, p_source text, p_hash text)
RETURNS SETOF jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT stellar_payments.attempt_json(a) FROM stellar_payments.attempts a
  JOIN stellar_payments.wallets w ON w.network = a.network AND w.source = a.source AND w.owner_id = a.owner_id
  WHERE a.owner_id = p_owner AND a.network = p_network AND a.source = p_source AND a.hash = p_hash;
$$;

CREATE FUNCTION public.stellar_read_reserved_attempt(p_owner uuid, p_network text, p_source text) RETURNS SETOF jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT stellar_payments.attempt_json(a) FROM stellar_payments.attempts a
  JOIN stellar_payments.wallets w ON w.network = a.network AND w.source = a.source AND w.owner_id = a.owner_id
  WHERE a.owner_id = p_owner AND a.network = p_network AND a.source = p_source AND a.state = 'reserved';
$$;

-- Records an outcome the server has read from the ledger. Not proof by itself.
CREATE FUNCTION public.stellar_confirm_attempt(p_owner uuid, p_id uuid, p_network text, p_source text, p_hash text,
  p_state text, p_ledger integer)
RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE existing stellar_payments.attempts;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('confirmed', 'failed', 'expired') OR p_ledger IS NULL OR p_ledger <= 0
  THEN RAISE EXCEPTION 'Invalid terminal evidence'; END IF;
  -- Same lock order as a reservation, so ownership can't change meanwhile.
  PERFORM 1 FROM stellar_payments.wallets w
    WHERE w.owner_id = p_owner AND w.network = p_network AND w.source = p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  SELECT * INTO existing FROM stellar_payments.attempts a
    WHERE a.id = p_id AND a.owner_id = p_owner AND a.network = p_network AND a.source = p_source AND a.hash = p_hash
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt identity conflict'; END IF;
  IF existing.state <> 'reserved' THEN
    -- Two checks of the same expired payment may cite different later ledgers.
    IF existing.state IS DISTINCT FROM p_state OR (p_state <> 'expired' AND existing.ledger IS DISTINCT FROM p_ledger)
    THEN RAISE EXCEPTION 'Terminal evidence conflict'; END IF;
    RETURN NEXT stellar_payments.attempt_json(existing); RETURN;
  END IF;
  IF p_state = 'expired' AND existing.max_time >= extract(epoch FROM clock_timestamp())
  THEN RAISE EXCEPTION 'Payment can still be applied'; END IF;
  UPDATE stellar_payments.attempts SET state = p_state, ledger = p_ledger WHERE id = existing.id RETURNING * INTO existing;
  RETURN NEXT stellar_payments.attempt_json(existing);
END;
$$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'public' AND p.proname IN ('stellar_issue_wallet_challenge', 'stellar_read_wallet_challenge',
      'stellar_consume_wallet_challenge', 'stellar_resolve_wallet', 'stellar_reserve_attempt', 'stellar_read_attempt',
      'stellar_read_attempt_by_hash', 'stellar_read_reserved_attempt', 'stellar_confirm_attempt'))
      OR n.nspname = 'stellar_payments'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    IF f::text NOT LIKE 'stellar_payments.%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END;
$$;
