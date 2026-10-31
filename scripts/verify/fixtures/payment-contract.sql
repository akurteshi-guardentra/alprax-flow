-- Experimental contract fixture only. NOT a Supabase migration or live baseline.
-- New server-owned attempts only; legacy browser-writable rows cannot be imported as trusted.
CREATE ROLE contract_browser NOLOGIN;
CREATE ROLE contract_backend NOLOGIN;
CREATE SCHEMA payment_contract;
REVOKE ALL ON SCHEMA payment_contract FROM PUBLIC;
GRANT USAGE ON SCHEMA payment_contract TO contract_browser, contract_backend;

CREATE TABLE payment_contract.attempts (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  provider_id text NOT NULL UNIQUE CHECK (provider_id <> ''),
  customer_id text NOT NULL CHECK (customer_id <> ''),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  currency text NOT NULL CHECK (currency = 'usd'),
  state text NOT NULL DEFAULT 'created' CHECK (state IN ('created', 'confirmed', 'canceled'))
);
CREATE TABLE payment_contract.funding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL UNIQUE REFERENCES payment_contract.attempts(id),
  owner_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency = 'usd'),
  state text NOT NULL DEFAULT 'pending_settlement' CHECK (state = 'pending_settlement')
);
ALTER TABLE payment_contract.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_contract.funding ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON payment_contract.attempts, payment_contract.funding TO contract_browser;
-- This setting represents an authenticated claim in the fixture, not an auth implementation.
CREATE POLICY own_attempts ON payment_contract.attempts FOR SELECT TO contract_browser
  USING (owner_id = nullif(current_setting('contract.user_id', true), '')::uuid);
CREATE POLICY own_funding ON payment_contract.funding FOR SELECT TO contract_browser
  USING (owner_id = nullif(current_setting('contract.user_id', true), '')::uuid);

CREATE FUNCTION payment_contract.confirm_provider_payment(
  p_attempt uuid, p_owner uuid, p_provider text, p_customer text,
  p_amount bigint, p_received bigint, p_currency text, p_status text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  a payment_contract.attempts%ROWTYPE;
  f payment_contract.funding%ROWTYPE;
BEGIN
  SELECT * INTO a FROM payment_contract.attempts WHERE id = p_attempt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown payment attempt'; END IF;
  -- Evidence must be retrieved by the trusted backend from the provider, never from a browser body.
  IF a.owner_id IS DISTINCT FROM p_owner
    OR a.provider_id IS DISTINCT FROM p_provider
    OR a.customer_id IS DISTINCT FROM p_customer
    OR a.amount_minor IS DISTINCT FROM p_amount
    OR a.amount_minor IS DISTINCT FROM p_received
    OR a.currency IS DISTINCT FROM p_currency
    OR p_status IS DISTINCT FROM 'succeeded'
  THEN RAISE EXCEPTION 'Payment evidence mismatch'; END IF;
  IF a.state NOT IN ('created', 'confirmed') THEN
    RAISE EXCEPTION 'Invalid payment transition';
  END IF;
  SELECT * INTO f FROM payment_contract.funding WHERE attempt_id = a.id;
  IF FOUND THEN
    IF a.state <> 'confirmed' OR f.owner_id IS DISTINCT FROM a.owner_id
      OR f.amount_minor IS DISTINCT FROM a.amount_minor OR f.currency IS DISTINCT FROM a.currency
      OR f.state <> 'pending_settlement'
    THEN RAISE EXCEPTION 'Inconsistent existing funding'; END IF;
    RETURN f.id;
  END IF;
  IF a.state = 'confirmed' THEN RAISE EXCEPTION 'Missing confirmed funding'; END IF;
  INSERT INTO payment_contract.funding(attempt_id, owner_id, amount_minor, currency)
    VALUES (a.id, a.owner_id, a.amount_minor, a.currency) RETURNING * INTO f;
  UPDATE payment_contract.attempts SET state = 'confirmed' WHERE id = a.id;
  RETURN f.id;
END;
$$;
REVOKE ALL ON FUNCTION payment_contract.confirm_provider_payment(uuid,uuid,text,text,bigint,bigint,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.confirm_provider_payment(uuid,uuid,text,text,bigint,bigint,text,text) TO contract_backend;
