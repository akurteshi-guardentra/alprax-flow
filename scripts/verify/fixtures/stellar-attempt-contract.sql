-- Offline storage candidate only. NOT a migration, deployed schema or authorization API.
-- Authenticated application integration, trusted confirmation and verified mappings remain required.
CREATE ROLE stellar_contract_reader NOLOGIN;
CREATE SCHEMA stellar_attempt_contract;
REVOKE ALL ON SCHEMA stellar_attempt_contract FROM PUBLIC;
GRANT USAGE ON SCHEMA stellar_attempt_contract TO stellar_contract_reader;

CREATE TABLE stellar_attempt_contract.attempts (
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
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','confirmed','failed')),
  ledger integer CHECK (ledger > 0),
  UNIQUE (network,hash),
  CHECK ((state = 'reserved' AND ledger IS NULL) OR (state <> 'reserved' AND ledger IS NOT NULL))
);
-- Across owners too: changing the claimed owner must not bypass source exclusion.
CREATE UNIQUE INDEX one_unresolved_source ON stellar_attempt_contract.attempts(network,source)
  WHERE state = 'reserved';
ALTER TABLE stellar_attempt_contract.attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_attempt_contract.attempts FROM PUBLIC;
GRANT SELECT ON stellar_attempt_contract.attempts TO stellar_contract_reader;
-- Synthetic claim only. A real integration must derive this from verified authentication.
CREATE POLICY own_attempts ON stellar_attempt_contract.attempts FOR SELECT TO stellar_contract_reader
  USING (owner_id = nullif(current_setting('stellar_contract.owner_id',true),'')::uuid);

CREATE FUNCTION stellar_attempt_contract.preserve_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Attempts must be retained'; END IF;
  IF ROW(NEW.id,NEW.owner_id,NEW.network,NEW.source,NEW.destination,NEW.hash,
    NEW.amount_stroops,NEW.max_fee_stroops,NEW.source_sequence,NEW.max_time,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.network,OLD.source,OLD.destination,OLD.hash,
    OLD.amount_stroops,OLD.max_fee_stroops,OLD.source_sequence,OLD.max_time,OLD.created_at)
    THEN RAISE EXCEPTION 'Attempt identity is immutable'; END IF;
  IF OLD.state <> 'reserved' AND ROW(NEW.state,NEW.ledger) IS DISTINCT FROM ROW(OLD.state,OLD.ledger)
    THEN RAISE EXCEPTION 'Terminal outcome is immutable'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.preserve_attempt() FROM PUBLIC;
CREATE TRIGGER preserve_attempt BEFORE UPDATE OR DELETE ON stellar_attempt_contract.attempts
  FOR EACH ROW EXECUTE FUNCTION stellar_attempt_contract.preserve_attempt();

-- Candidate trusted-backend surface. No browser may supply authenticated ownership.
CREATE ROLE stellar_contract_backend NOLOGIN;
GRANT USAGE ON SCHEMA stellar_attempt_contract TO stellar_contract_backend;
CREATE TABLE stellar_attempt_contract.wallet_mappings (
  network text NOT NULL CHECK (network = 'Test SDF Network ; September 2015'),
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  owner_id uuid NOT NULL,
  PRIMARY KEY (network,source)
);
ALTER TABLE stellar_attempt_contract.wallet_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_attempt_contract.wallet_mappings FROM PUBLIC;
-- Only fixture administrator seeds mappings; no runtime provisioning API yet.
CREATE FUNCTION stellar_attempt_contract.reserve_attempt(
  p_owner uuid,p_network text,p_source text,p_destination text,p_hash text,
  p_amount bigint,p_fee bigint,p_sequence bigint,p_max_time bigint
) RETURNS TABLE(attempt_id uuid,newly_reserved boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE inserted_id uuid; existing stellar_attempt_contract.attempts%ROWTYPE;
BEGIN
  PERFORM 1 FROM stellar_attempt_contract.wallet_mappings
    WHERE owner_id=p_owner AND network=p_network AND source=p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  INSERT INTO stellar_attempt_contract.attempts
    (owner_id,network,source,destination,hash,amount_stroops,max_fee_stroops,source_sequence,max_time)
    VALUES(p_owner,p_network,p_source,p_destination,p_hash,p_amount,p_fee,p_sequence,p_max_time)
    ON CONFLICT DO NOTHING RETURNING id INTO inserted_id;
  IF inserted_id IS NOT NULL THEN RETURN QUERY SELECT inserted_id,true; RETURN; END IF;
  -- A repeated hash must retain every immutable field, including after terminal outcome.
  SELECT * INTO existing FROM stellar_attempt_contract.attempts WHERE network=p_network AND hash=p_hash;
  IF FOUND THEN
    IF ROW(existing.owner_id,existing.source,existing.destination,existing.amount_stroops,
      existing.max_fee_stroops,existing.source_sequence,existing.max_time)
      IS DISTINCT FROM ROW(p_owner,p_source,p_destination,p_amount,p_fee,p_sequence,p_max_time)
      THEN RAISE EXCEPTION 'Attempt identity conflict'; END IF;
  ELSE
    SELECT * INTO existing FROM stellar_attempt_contract.attempts
      WHERE network=p_network AND source=p_source AND state='reserved';
    IF NOT FOUND OR existing.owner_id IS DISTINCT FROM p_owner THEN
      RAISE EXCEPTION 'Reservation requires reconciliation';
    END IF;
  END IF;
  RETURN QUERY SELECT existing.id,false; -- Existing identity never grants a fresh send.
END;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.reserve_attempt(uuid,text,text,text,text,bigint,bigint,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.reserve_attempt(uuid,text,text,text,text,bigint,bigint,bigint,bigint) TO stellar_contract_backend;

CREATE FUNCTION stellar_attempt_contract.read_attempt(p_owner uuid,p_id uuid)
RETURNS SETOF stellar_attempt_contract.attempts
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.* FROM stellar_attempt_contract.attempts a
  JOIN stellar_attempt_contract.wallet_mappings w ON w.network=a.network AND w.source=a.source AND w.owner_id=a.owner_id
  WHERE a.owner_id=p_owner AND a.id=p_id;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.read_attempt(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.read_attempt(uuid,uuid) TO stellar_contract_backend;

-- Ownership comes from the server-verified bearer, not a browser parameter.
CREATE FUNCTION stellar_attempt_contract.resolve_wallet(p_owner uuid,p_network text,p_source text)
RETURNS TABLE(owner_id uuid,network text,source text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT w.owner_id,w.network,w.source FROM stellar_attempt_contract.wallet_mappings w
  WHERE w.owner_id=p_owner AND w.network=p_network AND w.source=p_source;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.resolve_wallet(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.resolve_wallet(uuid,text,text) TO stellar_contract_backend;

-- Recover without the attempt ID when the reserve response was lost. Read-only:
-- absence never authorizes a send or clears an unresolved local observation.
CREATE FUNCTION stellar_attempt_contract.read_reserved_attempt(p_owner uuid,p_network text,p_source text)
RETURNS SETOF stellar_attempt_contract.attempts
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.* FROM stellar_attempt_contract.attempts a
  JOIN stellar_attempt_contract.wallet_mappings w
    ON w.network=a.network AND w.source=a.source AND w.owner_id=a.owner_id
  WHERE a.owner_id=p_owner AND a.network=p_network AND a.source=p_source AND a.state='reserved';
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.read_reserved_attempt(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.read_reserved_attempt(uuid,text,text) TO stellar_contract_backend;

-- Offline confirmation sink only. A trusted verifier must independently verify
-- the fixed-testnet ledger envelope before calling; these parameters are NOT proof.
-- 'failed' means verified on-ledger failure, never timeout, expiry or not-found.
-- The reservation backend and browser roles deliberately cannot call this sink.
CREATE ROLE stellar_contract_confirmer NOLOGIN;
GRANT USAGE ON SCHEMA stellar_attempt_contract TO stellar_contract_confirmer;
CREATE FUNCTION stellar_attempt_contract.confirm_attempt(
  p_owner uuid,p_id uuid,p_network text,p_source text,p_hash text,p_state text,p_ledger integer
) RETURNS SETOF stellar_attempt_contract.attempts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE existing stellar_attempt_contract.attempts%ROWTYPE;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('confirmed','failed') OR p_ledger IS NULL OR p_ledger <= 0
    THEN RAISE EXCEPTION 'Invalid terminal evidence'; END IF;
  -- Same lock ordering as reservation; ownership cannot change during confirmation.
  PERFORM 1 FROM stellar_attempt_contract.wallet_mappings
    WHERE owner_id=p_owner AND network=p_network AND source=p_source FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owned wallet unavailable'; END IF;
  SELECT * INTO existing FROM stellar_attempt_contract.attempts
    WHERE id=p_id AND owner_id=p_owner AND network=p_network AND source=p_source AND hash=p_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt identity conflict'; END IF;
  IF existing.state <> 'reserved' THEN
    IF ROW(existing.state,existing.ledger) IS DISTINCT FROM ROW(p_state,p_ledger)
      THEN RAISE EXCEPTION 'Terminal evidence conflict'; END IF;
    RETURN NEXT existing; RETURN;
  END IF;
  UPDATE stellar_attempt_contract.attempts SET state=p_state,ledger=p_ledger
    WHERE id=existing.id RETURNING * INTO existing;
  RETURN NEXT existing;
END;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.confirm_attempt(uuid,uuid,text,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.confirm_attempt(uuid,uuid,text,text,text,text,integer) TO stellar_contract_confirmer;
