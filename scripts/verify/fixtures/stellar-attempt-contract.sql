-- Offline storage candidate only. NOT a migration, deployed schema or authorization API.
-- Trusted reservation/confirmation functions and verified wallet ownership are still required.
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
