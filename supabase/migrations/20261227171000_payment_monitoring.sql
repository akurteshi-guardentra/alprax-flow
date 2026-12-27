-- Watches payments for signs of money laundering.
--
-- 1. Every payment is compared with the rules at the moment it is recorded, in
--    the same transaction, so none goes out unwatched. A match makes an alert
--    for a reviewer. It never stops a payment by itself.
-- 2. A reviewer decides: "fine" closes the alert, "pause" stops the person's
--    sending until a reviewer says "fine". Each decision is kept.
-- 3. The sender never learns about an alert. When paused, they are told only
--    that they can't send right now.
-- 4. Reviewers are listed by hand, need an authenticator code, and can't decide
--    about themselves.
--
-- The rules see only payments made through Alprax, not what a wallet receives
-- from elsewhere on Stellar. Amounts are in euros; test XLM counts
-- at a fixed rate.
--
-- Needs 20261227170000_id_check_before_sending.sql. It does not modify or delete
-- existing rows.

CREATE TABLE stellar_payments.rules (
  key text PRIMARY KEY CHECK (key IN ('large_payment', 'just_below', 'many_payments', 'many_recipients', 'high_total', 'pass_through', 'many_senders')),
  active boolean NOT NULL DEFAULT true,
  cents bigint CHECK (cents > 0),
  times integer CHECK (times > 0),
  period interval NOT NULL CHECK (period > interval '0')
);
-- Starting values, to be set by whoever is responsible for money laundering before real money.
INSERT INTO stellar_payments.rules (key, cents, times, period) VALUES
  ('large_payment', 100000, NULL, '1 day'),   -- one payment of 1,000 euros or more
  ('just_below', 100000, 3, '1 day'),         -- 3 payments of 80 to 100% of that
  ('many_payments', NULL, 10, '1 day'),       -- 10 payments
  ('many_recipients', NULL, 6, '1 day'),      -- 6 different people paid
  ('high_total', 500000, NULL, '30 days'),    -- 5,000 euros in all
  ('pass_through', 20000, NULL, '1 day'),     -- received 200 euros or more and sent on 80% of it
  ('many_senders', NULL, 5, '7 days');        -- paid by 5 different people; this alert is about the receiver

CREATE TABLE stellar_payments.alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- On purpose no reference to auth.users: alerts outlive an account.
  owner_id uuid NOT NULL,
  rule text NOT NULL REFERENCES stellar_payments.rules(key),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'paused', 'fine')),
  hits integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_attempt uuid NOT NULL REFERENCES stellar_payments.attempts(id),
  decided_at timestamptz,
  CHECK ((state = 'open') = (decided_at IS NULL))
);
-- More of the same adds to the alert instead of making another.
CREATE UNIQUE INDEX alerts_one_per_person_and_rule ON stellar_payments.alerts (owner_id, rule) WHERE state <> 'fine';
CREATE INDEX alerts_last ON stellar_payments.alerts (last_at DESC);
CREATE INDEX attempts_owner_created ON stellar_payments.attempts (owner_id, created_at);
CREATE INDEX attempts_destination_created ON stellar_payments.attempts (network, destination, created_at);

CREATE TABLE stellar_payments.alert_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_id uuid NOT NULL REFERENCES stellar_payments.alerts(id),
  reviewer uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('fine', 'pause')),
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE stellar_payments.reviewers (
  owner uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE stellar_payments.rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.alert_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_payments.reviewers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA stellar_payments FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION stellar_payments.keep_decisions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Decisions must be retained'; END;
$$;
CREATE TRIGGER keep_decisions BEFORE UPDATE OR DELETE ON stellar_payments.alert_decisions
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.keep_decisions();

-- Test money has no price, so 1 XLM counts as 25 cents.
CREATE FUNCTION stellar_payments.euro_cents(p_asset text, p_stroops bigint) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT p_stroops / 10000000.0 * CASE p_asset WHEN 'XLM' THEN 25 ELSE 100 END;
$$;

CREATE FUNCTION stellar_payments.watch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r stellar_payments.rules; about uuid; since timestamptz; hit boolean;
  receiver uuid; amount numeric := stellar_payments.euro_cents(NEW.asset, NEW.amount_stroops); received numeric; sent numeric;
BEGIN
  SELECT w.owner_id INTO receiver FROM stellar_payments.wallets w WHERE w.network = NEW.network AND w.source = NEW.destination;
  -- One at a time per person, so payments at the same moment count each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('watch:' || p::text, 0))
    FROM (SELECT DISTINCT p FROM unnest(ARRAY[NEW.owner_id, receiver]) p WHERE p IS NOT NULL ORDER BY p) people;
  FOR r IN SELECT * FROM stellar_payments.rules WHERE active ORDER BY key LOOP
    about := CASE WHEN r.key = 'many_senders' THEN receiver ELSE NEW.owner_id END;
    CONTINUE WHEN about IS NULL OR (r.key = 'many_senders' AND receiver = NEW.owner_id);
    -- What a reviewer found fine isn't counted again.
    SELECT greatest(clock_timestamp() - r.period, max(a.decided_at)) INTO since
      FROM stellar_payments.alerts a WHERE a.owner_id = about AND a.rule = r.key AND a.state = 'fine';
    hit := CASE r.key
      WHEN 'large_payment' THEN amount >= r.cents
      WHEN 'just_below' THEN amount >= r.cents * 0.8 AND amount < r.cents AND (SELECT count(*) >= r.times FROM stellar_payments.attempts a
        WHERE a.owner_id = about AND a.created_at > since AND a.state IN ('reserved', 'confirmed')
          AND stellar_payments.euro_cents(a.asset, a.amount_stroops) >= r.cents * 0.8 AND stellar_payments.euro_cents(a.asset, a.amount_stroops) < r.cents)
      WHEN 'many_payments' THEN (SELECT count(*) >= r.times FROM stellar_payments.attempts a
        WHERE a.owner_id = about AND a.created_at > since AND a.state IN ('reserved', 'confirmed'))
      WHEN 'many_recipients' THEN (SELECT count(DISTINCT a.destination) >= r.times FROM stellar_payments.attempts a
        WHERE a.owner_id = about AND a.created_at > since AND a.state IN ('reserved', 'confirmed'))
      WHEN 'high_total' THEN (SELECT coalesce(sum(stellar_payments.euro_cents(a.asset, a.amount_stroops)), 0) >= r.cents FROM stellar_payments.attempts a
        WHERE a.owner_id = about AND a.created_at > since AND a.state IN ('reserved', 'confirmed'))
      WHEN 'many_senders' THEN (SELECT count(DISTINCT a.owner_id) >= r.times FROM stellar_payments.attempts a
        WHERE a.network = NEW.network AND a.destination IN (SELECT w.source FROM stellar_payments.wallets w WHERE w.owner_id = about)
          AND a.owner_id <> about AND a.created_at > since AND a.state IN ('reserved', 'confirmed'))
      ELSE false END;
    IF r.key = 'pass_through' THEN
      SELECT coalesce(sum(stellar_payments.euro_cents(a.asset, a.amount_stroops)), 0) INTO received FROM stellar_payments.attempts a
        WHERE a.network = NEW.network AND a.destination IN (SELECT w.source FROM stellar_payments.wallets w WHERE w.owner_id = about)
          AND a.owner_id <> about AND a.created_at > since AND a.state = 'confirmed';
      SELECT coalesce(sum(stellar_payments.euro_cents(a.asset, a.amount_stroops)), 0) INTO sent FROM stellar_payments.attempts a
        WHERE a.owner_id = about AND a.created_at > since AND a.state IN ('reserved', 'confirmed');
      hit := received >= r.cents AND sent >= received * 0.8;
    END IF;
    IF hit THEN
      INSERT INTO stellar_payments.alerts AS a (owner_id, rule, last_attempt) VALUES (about, r.key, NEW.id)
        ON CONFLICT (owner_id, rule) WHERE state <> 'fine'
        DO UPDATE SET hits = a.hits + 1, last_at = clock_timestamp(), last_attempt = NEW.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE TRIGGER watch AFTER INSERT ON stellar_payments.attempts
  FOR EACH ROW EXECUTE FUNCTION stellar_payments.watch();

-- As before, and a paused person can't send.
CREATE OR REPLACE FUNCTION stellar_payments.refusal(p_owner uuid, p_network text, p_destination text, p_asset text, p_amount bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT identity_checks.passed(p_owner, p_network) THEN 'identity'
    WHEN EXISTS (SELECT 1 FROM stellar_payments.alerts a WHERE a.owner_id = p_owner AND a.state = 'paused') THEN 'paused' END;
$$;

-- For reviewers ------------------------------------------------------------

-- none: not a reviewer. code_needed: a reviewer who signed in without an authenticator code.
CREATE FUNCTION public.my_review_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM stellar_payments.reviewers r WHERE r.owner = person_search.signed_in_user()) THEN 'none'
    WHEN coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' THEN 'code_needed' ELSE 'ok' END;
$$;

-- Everything that waits for a decision or is paused, then the newest closed ones.
CREATE FUNCTION public.payment_alerts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.my_review_access() <> 'ok' THEN RAISE EXCEPTION 'Not a reviewer' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'rule', a.rule, 'state', a.state, 'hits', a.hits,
      'first_at', a.first_at, 'last_at', a.last_at, 'email', u.email, 'name', p.full_name, 'mine', a.owner_id = auth.uid(),
      'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'state', x.state, 'out', x.owner_id = a.owner_id,
          'cents', round(stellar_payments.euro_cents(x.asset, x.amount_stroops)), 'other', coalesce(ou.email, left(x.other, 6) || '…')) ORDER BY x.created_at DESC), '[]')
        FROM (SELECT t.*, CASE WHEN t.owner_id = a.owner_id THEN t.destination ELSE t.source END AS other
          FROM stellar_payments.attempts t WHERE t.owner_id = a.owner_id
            OR t.destination IN (SELECT w.source FROM stellar_payments.wallets w WHERE w.owner_id = a.owner_id)
          ORDER BY t.created_at DESC LIMIT 20) x
        LEFT JOIN stellar_payments.wallets ow ON ow.network = x.network AND ow.source = x.other
        LEFT JOIN auth.users ou ON ou.id = ow.owner_id),
      'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', d.at, 'decision', d.decision, 'note', d.note, 'by', du.email) ORDER BY d.id DESC), '[]')
        FROM stellar_payments.alert_decisions d LEFT JOIN auth.users du ON du.id = d.reviewer WHERE d.alert_id = a.id)
    ) ORDER BY a.state = 'fine', a.last_at DESC), '[]')
    FROM (SELECT * FROM stellar_payments.alerts ORDER BY state = 'fine', last_at DESC LIMIT 50) a
    LEFT JOIN auth.users u ON u.id = a.owner_id LEFT JOIN public.profiles p ON p.id = a.owner_id);
END;
$$;

CREATE FUNCTION public.decide_payment_alert(p_alert uuid, p_decision text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a stellar_payments.alerts;
BEGIN
  IF public.my_review_access() <> 'ok' THEN RAISE EXCEPTION 'Not a reviewer' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM stellar_payments.alerts WHERE id = p_alert FOR UPDATE;
  IF NOT FOUND OR a.state = 'fine' THEN RAISE EXCEPTION 'Alert is closed'; END IF;
  IF a.owner_id = auth.uid() THEN RAISE EXCEPTION 'Someone else must decide' USING ERRCODE = '42501'; END IF;
  INSERT INTO stellar_payments.alert_decisions (alert_id, reviewer, decision, note) VALUES (p_alert, auth.uid(), p_decision, btrim(p_note));
  UPDATE stellar_payments.alerts SET state = CASE p_decision WHEN 'pause' THEN 'paused' ELSE 'fine' END, decided_at = clock_timestamp()
    WHERE id = p_alert;
END;
$$;

REVOKE ALL ON FUNCTION stellar_payments.keep_decisions(), stellar_payments.euro_cents(text, bigint), stellar_payments.watch(),
  public.my_review_access(), public.payment_alerts(), public.decide_payment_alert(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_review_access(), public.payment_alerts(), public.decide_payment_alert(uuid, text, text) TO authenticated;
