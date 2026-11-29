-- Offline candidate, loaded AFTER stellar-attempt-contract.sql. Not a migration.
-- These roles trust a server-side verified owner and cryptographic proof verifier.
-- SQL stores/consumes evidence; it does not verify signatures itself.
CREATE ROLE stellar_challenge_issuer NOLOGIN;
CREATE ROLE stellar_wallet_provisioner NOLOGIN;
GRANT USAGE ON SCHEMA stellar_attempt_contract TO stellar_challenge_issuer, stellar_wallet_provisioner;
CREATE TABLE stellar_attempt_contract.wallet_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  source text NOT NULL CHECK(source ~ '^G[A-Z2-7]{55}$'),
  network text NOT NULL CHECK(network = 'Test SDF Network ; September 2015'),
  hash text NOT NULL UNIQUE CHECK(hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK(expires_at > issued_at AND expires_at <= issued_at + interval '180 seconds')
);
ALTER TABLE stellar_attempt_contract.wallet_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stellar_attempt_contract.wallet_challenges FROM PUBLIC;

CREATE FUNCTION stellar_attempt_contract.issue_wallet_challenge(p_owner uuid,p_source text,p_hash text,p_expires timestamptz)
RETURNS stellar_attempt_contract.wallet_challenges
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r stellar_attempt_contract.wallet_challenges; now_at timestamptz := clock_timestamp();
BEGIN
  IF p_expires IS NULL OR p_expires <= now_at OR p_expires > now_at + interval '180 seconds' THEN
    RAISE EXCEPTION 'Invalid challenge expiry';
  END IF;
  INSERT INTO stellar_attempt_contract.wallet_challenges(owner_id,source,network,hash,issued_at,expires_at)
    VALUES(p_owner,p_source,'Test SDF Network ; September 2015',p_hash,now_at,p_expires) RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE FUNCTION stellar_attempt_contract.consume_wallet_challenge(p_owner uuid,p_id uuid,p_source text,p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r stellar_attempt_contract.wallet_challenges; mapped_owner uuid;
BEGIN
  SELECT * INTO r FROM stellar_attempt_contract.wallet_challenges
    WHERE id=p_id AND owner_id=p_owner AND source=p_source AND hash=p_hash FOR UPDATE;
  IF NOT FOUND OR r.consumed_at IS NOT NULL OR r.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Challenge unavailable';
  END IF;
  INSERT INTO stellar_attempt_contract.wallet_mappings(network,source,owner_id)
    VALUES(r.network,r.source,r.owner_id) ON CONFLICT(network,source) DO NOTHING;
  SELECT owner_id INTO mapped_owner FROM stellar_attempt_contract.wallet_mappings
    WHERE network=r.network AND source=r.source FOR UPDATE;
  IF mapped_owner IS DISTINCT FROM r.owner_id THEN RAISE EXCEPTION 'Wallet already assigned'; END IF;
  -- A blocked mapping lock may outlive the challenge.
  IF r.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Challenge expired'; END IF;
  UPDATE stellar_attempt_contract.wallet_challenges SET consumed_at=clock_timestamp() WHERE id=r.id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.issue_wallet_challenge(uuid,text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION stellar_attempt_contract.consume_wallet_challenge(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.issue_wallet_challenge(uuid,text,text,timestamptz) TO stellar_challenge_issuer;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.consume_wallet_challenge(uuid,uuid,text,text) TO stellar_wallet_provisioner;

-- Exact private lookup for the proof verifier; no browser/issuer/list access.
-- A read is not a consumption grant: consume rechecks identity/expiry under lock.
CREATE FUNCTION stellar_attempt_contract.read_wallet_challenge(p_owner uuid,p_id uuid,p_source text)
RETURNS SETOF stellar_attempt_contract.wallet_challenges
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT * FROM stellar_attempt_contract.wallet_challenges
  WHERE owner_id=p_owner AND id=p_id AND source=p_source
    AND consumed_at IS NULL AND expires_at > clock_timestamp();
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.read_wallet_challenge(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.read_wallet_challenge(uuid,uuid,text) TO stellar_wallet_provisioner;

-- Read-only recovery of a committed provisioning result, including after expiry.
-- Current mapping must still belong to this owner; no signing authority implied.
CREATE FUNCTION stellar_attempt_contract.read_wallet_provisioning(p_owner uuid,p_id uuid,p_source text)
RETURNS TABLE(challenge_id uuid,owner_id uuid,source text,network text,consumed_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.id,c.owner_id,c.source,c.network,c.consumed_at
  FROM stellar_attempt_contract.wallet_challenges c
  JOIN stellar_attempt_contract.wallet_mappings m
    ON m.network=c.network AND m.source=c.source AND m.owner_id=c.owner_id
  WHERE c.id=p_id AND c.owner_id=p_owner AND c.source=p_source AND c.consumed_at IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION stellar_attempt_contract.read_wallet_provisioning(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stellar_attempt_contract.read_wallet_provisioning(uuid,uuid,text) TO stellar_wallet_provisioner;
