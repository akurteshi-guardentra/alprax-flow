-- Nobody can send money until their ID check has passed.
--
-- 1. stellar_payments.refusal() decides on every new payment. It answers why the
--    payment can't go, or null when it can. Later rules (limits, a stop for all
--    payments) replace only that function.
-- 2. stellar_reserve_attempt asks it before it records a payment. The app signs
--    a payment only after it is recorded, so a refused one is never signed.
-- 3. Our own test accounts can't pass a real ID check, because no real ID may be
--    used in tests. They are listed by id, and count only on Stellar's testnet.
-- 4. Each payment records its money: 'XLM', or 'EUR:<issuer>' for test euros.
--
-- Needs 20261225090000_stellar_payments.sql, 20261226150000_usernames.sql and
-- 20261226170000_identity_checks.sql. It does not modify or delete existing rows.

CREATE TABLE identity_checks.test_accounts (
  owner uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE identity_checks.test_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON identity_checks.test_accounts FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO identity_checks.test_accounts (owner)
  SELECT id FROM auth.users WHERE email IN ('alprax.test1@guardentra.com', 'alprax.test2@guardentra.com');

-- The newest check with an outcome counts. Starting another one changes nothing
-- until it is handed in, and a passed check that is reviewed again stops counting.
CREATE FUNCTION identity_checks.passed(p_owner uuid, p_network text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT s.state = 'approved' FROM identity_checks.sessions s
      WHERE s.owner = p_owner AND s.state IN ('approved', 'checking', 'declined')
      ORDER BY s.started_at DESC LIMIT 1), false)
    OR (p_network = 'Test SDF Network ; September 2015'
      AND EXISTS (SELECT 1 FROM identity_checks.test_accounts a WHERE a.owner = p_owner));
$$;

-- Why this payment can't go, or null. Without a destination, asset and
-- amount it answers whether the person can send at all.
CREATE FUNCTION stellar_payments.refusal(p_owner uuid, p_network text, p_destination text, p_asset text, p_amount bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT identity_checks.passed(p_owner, p_network) THEN 'identity' END;
$$;

ALTER TABLE stellar_payments.attempts ADD COLUMN asset text NOT NULL DEFAULT 'XLM' CHECK (asset ~ '^(XLM|EUR:G[A-Z2-7]{55})$');

CREATE OR REPLACE FUNCTION stellar_payments.preserve_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Attempts must be retained'; END IF;
  IF ROW(NEW.id, NEW.owner_id, NEW.network, NEW.source, NEW.destination, NEW.hash, NEW.asset, NEW.amount_stroops,
      NEW.max_fee_stroops, NEW.source_sequence, NEW.max_time, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id, OLD.owner_id, OLD.network, OLD.source, OLD.destination, OLD.hash, OLD.asset, OLD.amount_stroops,
      OLD.max_fee_stroops, OLD.source_sequence, OLD.max_time, OLD.created_at)
  THEN RAISE EXCEPTION 'Attempt identity is immutable'; END IF;
  IF OLD.state <> 'reserved' AND ROW(NEW.state, NEW.ledger) IS DISTINCT FROM ROW(OLD.state, OLD.ledger)
  THEN RAISE EXCEPTION 'Terminal outcome is immutable'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION stellar_payments.attempt_json(a stellar_payments.attempts) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('id', a.id, 'owner_id', a.owner_id, 'network', a.network, 'source', a.source,
    'destination', a.destination, 'hash', a.hash, 'asset', a.asset, 'amount_stroops', a.amount_stroops::text,
    'max_fee_stroops', a.max_fee_stroops::text, 'source_sequence', a.source_sequence::text,
    'max_time', a.max_time::text, 'state', a.state, 'ledger', a.ledger);
$$;

-- As before, and a new payment is refused when refusal() gives a reason. Callers
-- that don't know about p_asset yet still work, and send XLM.
DROP FUNCTION public.stellar_reserve_attempt(uuid, text, text, text, text, bigint, bigint, bigint, bigint);
CREATE FUNCTION public.stellar_reserve_attempt(p_owner uuid, p_network text, p_source text, p_destination text,
  p_hash text, p_amount bigint, p_fee bigint, p_sequence bigint, p_max_time bigint, p_asset text DEFAULT 'XLM')
RETURNS TABLE (attempt_id uuid, newly_reserved boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE inserted uuid; existing stellar_payments.attempts; reason text;
BEGIN
  PERFORM 1 FROM stellar_payments.wallets w
    WHERE w.owner_id = p_owner AND w.network = p_network AND w.source = p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  -- A payment that is already recorded or open is answered below, as before.
  IF NOT EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.network = p_network
    AND (a.hash = p_hash OR (a.source = p_source AND a.state = 'reserved')))
  THEN
    reason := stellar_payments.refusal(p_owner, p_network, p_destination, p_asset, p_amount);
    IF reason IS NOT NULL THEN RAISE EXCEPTION 'Payment refused' USING ERRCODE = 'AX001', DETAIL = reason; END IF;
    INSERT INTO stellar_payments.attempts
        (owner_id, network, source, destination, hash, asset, amount_stroops, max_fee_stroops, source_sequence, max_time)
      VALUES (p_owner, p_network, p_source, p_destination, p_hash, p_asset, p_amount, p_fee, p_sequence, p_max_time)
      ON CONFLICT DO NOTHING RETURNING id INTO inserted;
  END IF;
  IF inserted IS NOT NULL THEN RETURN QUERY SELECT inserted, true; RETURN; END IF;
  -- A repeated hash must describe the same payment.
  SELECT * INTO existing FROM stellar_payments.attempts a WHERE a.network = p_network AND a.hash = p_hash;
  IF FOUND THEN
    IF ROW(existing.owner_id, existing.source, existing.destination, existing.asset, existing.amount_stroops,
        existing.max_fee_stroops, existing.source_sequence, existing.max_time)
      IS DISTINCT FROM ROW(p_owner, p_source, p_destination, p_asset, p_amount, p_fee, p_sequence, p_max_time)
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

-- Lets the app say it before the person tries. The server decides again on each payment.
CREATE FUNCTION public.my_sending_block() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT stellar_payments.refusal(person_search.signed_in_user(), 'Test SDF Network ; September 2015', NULL, NULL, NULL);
$$;

REVOKE ALL ON FUNCTION identity_checks.passed(uuid, text), stellar_payments.refusal(uuid, text, text, text, bigint),
  public.my_sending_block(), public.stellar_reserve_attempt(uuid, text, text, text, text, bigint, bigint, bigint, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_sending_block() TO authenticated;
GRANT EXECUTE ON FUNCTION public.stellar_reserve_attempt(uuid, text, text, text, text, bigint, bigint, bigint, bigint, text) TO service_role;
