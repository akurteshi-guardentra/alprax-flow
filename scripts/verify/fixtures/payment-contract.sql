-- Experimental contract fixture only. NOT a Supabase migration or live baseline.
-- New server-owned attempts only; legacy browser-writable rows cannot be imported as trusted.
CREATE ROLE contract_browser NOLOGIN;
CREATE ROLE contract_backend NOLOGIN;
CREATE ROLE contract_provisioner NOLOGIN;
CREATE SCHEMA payment_contract;
REVOKE ALL ON SCHEMA payment_contract FROM PUBLIC;
GRANT USAGE ON SCHEMA payment_contract TO contract_browser, contract_backend, contract_provisioner;

-- Only a separate provisioning role may register externally verified mappings.
CREATE TABLE payment_contract.customer_mappings (
  owner_id uuid PRIMARY KEY,
  customer_id text NOT NULL UNIQUE CHECK (customer_id ~ '^cus_[a-zA-Z0-9]+$'),
  provider_account_id text NOT NULL CHECK (provider_account_id ~ '^acct_[a-zA-Z0-9]+$'),
  livemode boolean NOT NULL
);
ALTER TABLE payment_contract.customer_mappings ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION payment_contract.register_customer_mapping(p_owner uuid, p_customer text, p_account text, p_live boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE existing payment_contract.customer_mappings%ROWTYPE;
BEGIN
  IF p_owner IS NULL OR p_customer IS NULL OR p_customer !~ '^cus_[a-zA-Z0-9]+$'
    OR p_account IS NULL OR p_account !~ '^acct_[a-zA-Z0-9]+$' OR p_live IS NULL
  THEN RAISE EXCEPTION 'Invalid customer mapping'; END IF;
  INSERT INTO payment_contract.customer_mappings(owner_id,customer_id,provider_account_id,livemode)
    VALUES(p_owner,p_customer,p_account,p_live) ON CONFLICT(owner_id) DO NOTHING;
  SELECT * INTO existing FROM payment_contract.customer_mappings
    WHERE owner_id=p_owner FOR UPDATE;
  IF existing.customer_id IS DISTINCT FROM p_customer OR existing.provider_account_id IS DISTINCT FROM p_account
    OR existing.livemode IS DISTINCT FROM p_live THEN
    RAISE EXCEPTION 'Customer mapping conflict';
  END IF;
  RETURN existing.customer_id;
END;
$$;
REVOKE ALL ON FUNCTION payment_contract.register_customer_mapping(uuid,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.register_customer_mapping(uuid,text,text,boolean) TO contract_provisioner;
CREATE FUNCTION payment_contract.resolve_customer(p_owner uuid)
RETURNS TABLE(owner_id uuid, customer_id text, provider_account_id text, livemode boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$ SELECT owner_id,customer_id,provider_account_id,livemode FROM payment_contract.customer_mappings WHERE owner_id=p_owner; $$;
REVOKE ALL ON FUNCTION payment_contract.resolve_customer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.resolve_customer(uuid) TO contract_backend;

CREATE TABLE payment_contract.attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  idempotency_key text NOT NULL DEFAULT gen_random_uuid()::text CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  provider_id text UNIQUE CHECK (provider_id <> ''),
  customer_id text NOT NULL CHECK (customer_id <> ''),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  currency text NOT NULL CHECK (currency = 'usd'),
  state text NOT NULL DEFAULT 'created' CHECK (state IN ('reserved', 'created', 'confirmed', 'canceled')),
  UNIQUE (owner_id, idempotency_key),
  CHECK (state NOT IN ('created', 'confirmed') OR provider_id IS NOT NULL)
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

-- The trusted backend authenticates the owner and resolves their customer mapping.
-- Reserve before calling a provider; use the returned server UUID as the provider key.
CREATE FUNCTION payment_contract.reserve_attempt(
  p_owner uuid, p_key text, p_customer text, p_amount bigint, p_currency text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE a payment_contract.attempts%ROWTYPE;
BEGIN
  IF p_owner IS NULL OR p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 128
    OR p_customer IS NULL OR length(btrim(p_customer)) = 0
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000000
    OR p_currency IS DISTINCT FROM 'usd'
  THEN RAISE EXCEPTION 'Invalid attempt request'; END IF;
  INSERT INTO payment_contract.attempts(owner_id,idempotency_key,customer_id,amount_minor,currency,state)
    VALUES(p_owner,p_key,p_customer,p_amount,p_currency,'reserved')
    ON CONFLICT(owner_id,idempotency_key) DO NOTHING;
  SELECT * INTO a FROM payment_contract.attempts
    WHERE owner_id=p_owner AND idempotency_key=p_key FOR UPDATE;
  IF a.customer_id IS DISTINCT FROM p_customer OR a.amount_minor IS DISTINCT FROM p_amount
    OR a.currency IS DISTINCT FROM p_currency
  THEN RAISE EXCEPTION 'Idempotency key input mismatch'; END IF;
  IF a.state = 'canceled' THEN RAISE EXCEPTION 'Canceled attempt cannot be reused'; END IF;
  RETURN a.id;
END;
$$;
REVOKE ALL ON FUNCTION payment_contract.reserve_attempt(uuid,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.reserve_attempt(uuid,text,text,bigint,text) TO contract_backend;

CREATE FUNCTION payment_contract.bind_provider_attempt(
  p_attempt uuid, p_owner uuid, p_provider text, p_customer text, p_amount bigint, p_currency text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE a payment_contract.attempts%ROWTYPE;
BEGIN
  SELECT * INTO a FROM payment_contract.attempts WHERE id=p_attempt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown payment attempt'; END IF;
  IF a.owner_id IS DISTINCT FROM p_owner OR a.customer_id IS DISTINCT FROM p_customer
    OR a.amount_minor IS DISTINCT FROM p_amount OR a.currency IS DISTINCT FROM p_currency
    OR p_provider IS NULL OR length(btrim(p_provider)) = 0
  THEN RAISE EXCEPTION 'Provider binding mismatch'; END IF;
  IF a.state NOT IN ('reserved','created','confirmed') THEN RAISE EXCEPTION 'Invalid binding transition'; END IF;
  IF a.provider_id IS NOT NULL THEN
    IF a.provider_id IS DISTINCT FROM p_provider THEN RAISE EXCEPTION 'Provider binding conflict'; END IF;
    RETURN a.id;
  END IF;
  UPDATE payment_contract.attempts SET provider_id=p_provider,state='created' WHERE id=a.id;
  RETURN a.id;
END;
$$;
REVOKE ALL ON FUNCTION payment_contract.bind_provider_attempt(uuid,uuid,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.bind_provider_attempt(uuid,uuid,text,text,bigint,text) TO contract_backend;

CREATE FUNCTION payment_contract.read_attempt(p_attempt uuid, p_owner uuid)
RETURNS SETOF payment_contract.attempts
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$ SELECT * FROM payment_contract.attempts WHERE id=p_attempt AND owner_id=p_owner; $$;
REVOKE ALL ON FUNCTION payment_contract.read_attempt(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payment_contract.read_attempt(uuid,uuid) TO contract_backend;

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
