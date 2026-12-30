-- The owner's own test with real money: two accounts of one person, about 20 euros.
--
-- Not in supabase/migrations on purpose: nothing may add this to a project except
-- .github/workflows/real-money-test.yml, after supabase/real-money-test/switch.json
-- was changed. See docs/REAL-MONEY-TEST.md.
--
-- Every rule stands here, in the database, and is asked before Alprax adds its
-- signature. The upper limits are part of the tables, so no setting can go above them.
-- It names no table of the test euros and changes nothing that exists.

CREATE SCHEMA real_money_test;
REVOKE ALL ON SCHEMA real_money_test FROM PUBLIC, anon, authenticated;

CREATE TABLE real_money_test.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  -- false stops everything new at once. What was accepted before still finishes.
  open boolean NOT NULL DEFAULT false,
  max_payment_cents integer NOT NULL DEFAULT 500 CHECK (max_payment_cents BETWEEN 1 AND 500),
  max_day_cents integer NOT NULL DEFAULT 2000 CHECK (max_day_cents BETWEEN 1 AND 2000),
  -- All euros ever bought, not per day.
  max_bought_cents integer NOT NULL DEFAULT 2000 CHECK (max_bought_cents BETWEEN 1 AND 2000),
  max_payments_a_day integer NOT NULL DEFAULT 50 CHECK (max_payments_a_day BETWEEN 1 AND 50),
  -- The person's own address at their exchange, for the money that is left at the end.
  return_address text CHECK (return_address ~ '^G[A-Z2-7]{55}$'),
  return_memo_type text CHECK (return_memo_type IN ('id', 'text')),
  return_memo text CHECK (octet_length(return_memo) BETWEEN 1 AND 28 AND (return_memo_type <> 'id' OR return_memo ~ '^[0-9]{1,19}$')),
  CHECK ((return_memo IS NULL) = (return_memo_type IS NULL))
);
INSERT INTO real_money_test.settings DEFAULT VALUES;

-- At most two accounts, added by hand. Both belong to the owner of Alprax.
CREATE TABLE real_money_test.people (
  slot smallint PRIMARY KEY CHECK (slot IN (1, 2)),
  -- Closing the Alprax account must not lose the only copy of the wallet.
  owner uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  -- A random key made for this wallet only, locked by the server key of this version.
  locked_key text,
  lock_version smallint,
  source text UNIQUE CHECK (source ~ '^G[A-Z2-7]{55}$'),
  -- The wallet's secret, encrypted in the browser with the key above.
  secret text CHECK (length(secret) BETWEEN 60 AND 400),
  opened_at timestamptz,
  CHECK ((locked_key IS NULL) = (lock_version IS NULL)),
  CHECK ((source IS NULL) = (secret IS NULL) AND (source IS NULL OR locked_key IS NOT NULL))
);

CREATE FUNCTION real_money_test.keep_wallet() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.source IS NULL AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' OR (OLD.source IS NOT NULL AND ROW(NEW.slot, NEW.owner, NEW.source, NEW.secret)
    IS DISTINCT FROM ROW(OLD.slot, OLD.owner, OLD.source, OLD.secret))
  THEN RAISE EXCEPTION 'A wallet with real money must be kept'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER keep_wallet BEFORE UPDATE OR DELETE ON real_money_test.people
  FOR EACH ROW EXECUTE FUNCTION real_money_test.keep_wallet();

-- Every transaction that Alprax signs, saved before it is sent.
--   open: sets up a wallet.            buy: Alprax's XLM become euros in a wallet.
--   pay: from one wallet to the other. back: euros become Alprax's XLM again.
--   finish: XLM go to the person's exchange.
CREATE TABLE real_money_test.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('open', 'buy', 'pay', 'back', 'finish')),
  source text NOT NULL CHECK (source ~ '^G[A-Z2-7]{55}$'),
  destination text NOT NULL CHECK (destination ~ '^G[A-Z2-7]{55}$' AND destination <> source),
  hash text NOT NULL UNIQUE CHECK (hash ~ '^[a-f0-9]{64}$'),
  cents integer NOT NULL CHECK (cents BETWEEN 0 AND 1000000 AND (cents > 0) = (kind IN ('buy', 'pay', 'back'))),
  -- XLM: the most that buying may cost, the least that selling must bring, or what is sent.
  xlm text NOT NULL CHECK (xlm ~ '^[0-9]{1,9}\.[0-9]{7}$'),
  envelope text NOT NULL CHECK (length(envelope) <= 4096),
  sequence bigint NOT NULL CHECK (sequence > 0),
  max_time bigint NOT NULL CHECK (max_time > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'confirmed', 'failed', 'expired')),
  ledger integer CHECK (ledger > 0),
  CHECK ((state = 'reserved') = (ledger IS NULL))
);
-- One at a time per account, Alprax's own included.
CREATE UNIQUE INDEX payments_one_open ON real_money_test.payments (source) WHERE state = 'reserved';

CREATE FUNCTION real_money_test.keep_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state <> 'reserved'
    OR to_jsonb(NEW) - 'state' - 'ledger' IS DISTINCT FROM to_jsonb(OLD) - 'state' - 'ledger'
  THEN RAISE EXCEPTION 'Payments must be kept as they are'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER keep_payment BEFORE UPDATE OR DELETE ON real_money_test.payments
  FOR EACH ROW EXECUTE FUNCTION real_money_test.keep_payment();

ALTER TABLE real_money_test.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_money_test.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_money_test.payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA real_money_test FROM PUBLIC, anon, authenticated, service_role;

-- Large integers leave as text: a sequence number is too big for a JSON number.
CREATE FUNCTION real_money_test.as_json(p real_money_test.payments) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT to_jsonb(p) || jsonb_build_object('sequence', p.sequence::text, 'max_time', p.max_time::text);
$$;

CREATE FUNCTION real_money_test.used(p_kind text, p_owner uuid, p_since timestamptz) RETURNS TABLE (cents bigint, times bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(p.cents), 0), count(*) FROM real_money_test.payments p
  WHERE p.kind = p_kind AND p.state IN ('reserved', 'confirmed') AND (p_owner IS NULL OR p.owner = p_owner)
    AND (p_since IS NULL OR p.created_at > p_since);
$$;

-- Everything the server needs to know about a person. Null for everyone but the two.
CREATE FUNCTION public.real_money_person(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('open', s.open, 'slot', me.slot, 'locked_key', me.locked_key, 'lock_version', me.lock_version,
    'source', me.source, 'secret', me.secret, 'opened', me.opened_at IS NOT NULL,
    'other', (SELECT o.source FROM real_money_test.people o WHERE o.slot <> me.slot AND o.opened_at IS NOT NULL),
    'payment_cents', s.max_payment_cents,
    'day_left_cents', greatest(0, s.max_day_cents - (SELECT u.cents FROM real_money_test.used('pay', p_owner, clock_timestamp() - interval '24 hours') u)),
    'buy_left_cents', greatest(0, s.max_bought_cents - (SELECT u.cents FROM real_money_test.used('buy', NULL, NULL) u)),
    'return_address', s.return_address, 'return_memo_type', s.return_memo_type, 'return_memo', s.return_memo,
    'payments', (SELECT coalesce(jsonb_agg(real_money_test.as_json(p) ORDER BY p.created_at DESC), '[]') FROM (
      SELECT * FROM real_money_test.payments q WHERE q.owner = p_owner OR q.destination = me.source ORDER BY q.created_at DESC LIMIT 20) p))
  FROM real_money_test.people me, real_money_test.settings s WHERE me.owner = p_owner;
$$;

-- Both save once. Whoever comes second gets what is there already.
CREATE FUNCTION public.real_money_save_key(p_owner uuid, p_locked_key text, p_version smallint) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE real_money_test.people SET locked_key = p_locked_key, lock_version = p_version
    WHERE owner = p_owner AND locked_key IS NULL AND (SELECT s.open FROM real_money_test.settings s);
  SELECT public.real_money_person(p_owner);
$$;
CREATE FUNCTION public.real_money_save_wallet(p_owner uuid, p_source text, p_secret text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE real_money_test.people SET source = p_source, secret = p_secret
    WHERE owner = p_owner AND source IS NULL AND (SELECT s.open FROM real_money_test.settings s);
  SELECT public.real_money_person(p_owner);
$$;

CREATE FUNCTION public.real_money_find(p_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT real_money_test.as_json(p) FROM real_money_test.payments p WHERE p.hash = p_hash;
$$;
-- The one still open for this account, if any.
CREATE FUNCTION public.real_money_waiting(p_source text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT real_money_test.as_json(p) FROM real_money_test.payments p WHERE p.source = p_source AND p.state = 'reserved';
$$;

-- Decides on a new payment and saves it. Call it only after checking the signed
-- transaction, and send nothing that it did not accept.
CREATE FUNCTION public.real_money_reserve(p_owner uuid, p_kind text, p_treasury text, p_source text, p_destination text,
  p_hash text, p_cents integer, p_xlm text, p_envelope text, p_sequence bigint, p_max_time bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE s real_money_test.settings; me real_money_test.people; other text; saved real_money_test.payments; reason text;
BEGIN
  -- One at a time for everyone, so that limits count payments made at the same moment.
  SELECT * INTO STRICT s FROM real_money_test.settings FOR UPDATE;
  SELECT * INTO saved FROM real_money_test.payments p WHERE p.hash = p_hash;
  IF FOUND THEN
    IF saved.owner IS DISTINCT FROM p_owner THEN RAISE EXCEPTION 'Not this person''s payment'; END IF;
    RETURN real_money_test.as_json(saved);
  END IF;
  SELECT * INTO me FROM real_money_test.people p WHERE p.owner = p_owner;
  SELECT p.source INTO other FROM real_money_test.people p WHERE p.slot <> me.slot AND p.opened_at IS NOT NULL;
  reason := CASE
    WHEN me.slot IS NULL THEN 'not-yours'
    WHEN NOT s.open THEN 'closed'
    -- Who may pay whom. Anything else is refused, whatever the server was told.
    WHEN NOT coalesce(CASE p_kind
      WHEN 'open' THEN me.opened_at IS NULL AND p_source = p_treasury AND p_destination = me.source
      WHEN 'buy' THEN me.opened_at IS NOT NULL AND p_source = p_treasury AND p_destination = me.source
      WHEN 'pay' THEN me.opened_at IS NOT NULL AND p_source = me.source AND p_destination = other
      WHEN 'back' THEN me.opened_at IS NOT NULL AND p_source = me.source AND p_destination = p_treasury
      WHEN 'finish' THEN p_source = p_treasury AND p_destination = s.return_address END, false) THEN 'not-allowed'
    WHEN EXISTS (SELECT 1 FROM real_money_test.payments p WHERE p.source = p_source AND p.state = 'reserved') THEN 'waiting'
    WHEN p_kind = 'pay' AND p_cents > s.max_payment_cents THEN 'payment-limit'
    WHEN p_kind = 'pay' AND (SELECT u.cents + p_cents > s.max_day_cents OR u.times >= s.max_payments_a_day
      FROM real_money_test.used('pay', p_owner, clock_timestamp() - interval '24 hours') u) THEN 'day-limit'
    WHEN p_kind = 'buy' AND (SELECT u.cents + p_cents > s.max_bought_cents FROM real_money_test.used('buy', NULL, NULL) u) THEN 'buy-limit' END;
  IF reason IS NOT NULL THEN RAISE EXCEPTION 'Payment refused' USING ERRCODE = 'AX001', DETAIL = reason; END IF;
  INSERT INTO real_money_test.payments (owner, kind, source, destination, hash, cents, xlm, envelope, sequence, max_time)
    VALUES (p_owner, p_kind, p_source, p_destination, p_hash, p_cents, p_xlm, p_envelope, p_sequence, p_max_time) RETURNING * INTO saved;
  RETURN real_money_test.as_json(saved);
END;
$$;

-- Records an outcome the server has read from the ledger.
CREATE FUNCTION public.real_money_settle(p_hash text, p_state text, p_ledger integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE saved real_money_test.payments;
BEGIN
  SELECT * INTO STRICT saved FROM real_money_test.payments p WHERE p.hash = p_hash FOR UPDATE;
  IF saved.state = 'reserved' THEN
    IF p_state = 'expired' AND saved.max_time >= extract(epoch FROM clock_timestamp()) THEN RAISE EXCEPTION 'Payment can still go through'; END IF;
    UPDATE real_money_test.payments SET state = p_state, ledger = p_ledger WHERE id = saved.id RETURNING * INTO saved;
    IF saved.kind = 'open' AND saved.state = 'confirmed' THEN
      UPDATE real_money_test.people SET opened_at = clock_timestamp() WHERE owner = saved.owner AND source = saved.destination;
    END IF;
  ELSIF saved.state <> p_state THEN RAISE EXCEPTION 'Different outcome'; END IF;
  RETURN real_money_test.as_json(saved);
END;
$$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'real_money_test' OR (n.nspname = 'public' AND p.proname LIKE 'real\_money\_%')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    IF f::text NOT LIKE 'real_money_test.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f); END IF;
  END LOOP;
END;
$$;
