-- Many people can open an account at the same moment.
--
-- 1. The ledger takes one transaction at a time from each account. Openings
--    therefore go through helper accounts of Alprax's, each lent to one person
--    until their opening has arrived or can no longer arrive.
-- 2. The limit of 5 openings a day counts accounts, not tries. A try that Alprax
--    or the ledger lost must not lock anyone out.
--
-- Needs 20261227200000_euro_payments.sql. It does not modify or delete existing
-- rows, and people who were locked out by repeated tries can go on at once.

-- As before, except for how openings are counted.
CREATE OR REPLACE FUNCTION public.stellar_open_wallet(p_owner uuid, p_network text, p_source text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE mapped_owner uuid; others bigint; tries bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('stellar_open_wallet:' || p_owner, 0));
  -- Each opened account hands out test money once. Tries cost only a fee, so their limit is far away.
  SELECT count(DISTINCT source) FILTER (WHERE source <> p_source), count(*) INTO others, tries
    FROM stellar_payments.openings WHERE owner_id = p_owner AND opened_at > clock_timestamp() - interval '24 hours';
  IF others >= 5 OR tries >= 100
  THEN RAISE EXCEPTION 'Too many openings' USING ERRCODE = 'AX001', DETAIL = 'too-many-openings'; END IF;
  INSERT INTO stellar_payments.wallets (network, source, owner_id) VALUES (p_network, p_source, p_owner)
    ON CONFLICT (network, source) DO NOTHING;
  SELECT owner_id INTO mapped_owner FROM stellar_payments.wallets WHERE network = p_network AND source = p_source;
  IF mapped_owner IS DISTINCT FROM p_owner THEN RAISE EXCEPTION 'Wallet already assigned'; END IF;
  INSERT INTO stellar_payments.openings (owner_id, source) VALUES (p_owner, p_source);
  RETURN NEXT jsonb_build_object('source', p_source);
END;
$$;

-- The payment server derives each helper's key from its number.
CREATE TABLE stellar_payments.helpers (
  number integer PRIMARY KEY,
  owner_id uuid,
  lent_until timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE INDEX helpers_by_owner ON stellar_payments.helpers (owner_id);
INSERT INTO stellar_payments.helpers (number) SELECT generate_series(0, 299);
ALTER TABLE stellar_payments.helpers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_payments.helpers FROM PUBLIC, anon, authenticated, service_role;

-- One helper per person: the one they have, or else a free one. Null when all are lent.
-- An opening runs out after 120 seconds, so a helper lent again has nothing under way.
CREATE FUNCTION public.stellar_lend_helper(p_owner uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE chosen integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('stellar_lend_helper:' || p_owner, 0));
  SELECT h.number INTO chosen FROM stellar_payments.helpers h
    WHERE h.owner_id = p_owner AND h.lent_until > clock_timestamp() LIMIT 1 FOR UPDATE;
  IF chosen IS NULL THEN
    SELECT h.number INTO chosen FROM stellar_payments.helpers h
      WHERE h.lent_until <= clock_timestamp() ORDER BY h.number LIMIT 1 FOR UPDATE SKIP LOCKED;
  END IF;
  UPDATE stellar_payments.helpers SET owner_id = p_owner, lent_until = clock_timestamp() + interval '130 seconds' WHERE number = chosen;
  RETURN NEXT jsonb_build_object('number', chosen);
END;
$$;

-- Once an opening has arrived, the next person can have its helper.
CREATE FUNCTION public.stellar_return_helper(p_owner uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE stellar_payments.helpers SET lent_until = '-infinity' WHERE owner_id = p_owner AND lent_until > clock_timestamp();
  RETURN NEXT jsonb_build_object('returned', FOUND);
END;
$$;

REVOKE ALL ON FUNCTION public.stellar_lend_helper(uuid), public.stellar_return_helper(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stellar_lend_helper(uuid), public.stellar_return_helper(uuid) TO service_role;
