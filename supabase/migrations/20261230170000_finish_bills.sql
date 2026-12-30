-- Finishes bills while nobody has the app open: hands the money to the company, or
-- gives it back. Until now that happened only when the person came back.
--
-- Every minute the database looks for open bills. If there are any, it asks the
-- payment server to go on, and shows it a ticket that works once. So there is no
-- lasting password, and nobody else can start this. The server gets no more than the
-- bills that are due, and does with each what it does when the person looks.
--
-- Nothing happens until bills.server holds the payment server's address:
--   insert into bills.server (url) values ('https://PROJECT.supabase.co/functions/v1/stellar-payments');
--
-- Needs 20261227160000_security_watch.sql and 20261230100000_bill_payments.sql.
-- It does not modify or delete existing rows.

CREATE TABLE bills.server (
  only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  url text NOT NULL CHECK (url ~ '^https://[a-z0-9.-]+/[a-z0-9/-]+[a-z0-9]$'),
  ticket bytea, -- Only its fingerprint.
  ticket_until timestamptz
);

-- When to look at an open bill again. A bill without a row here wasn't looked at yet.
CREATE TABLE bills.looks (
  bill uuid PRIMARY KEY REFERENCES bills.payments(id) ON DELETE CASCADE,
  times integer NOT NULL,
  again_at timestamptz NOT NULL
);
CREATE INDEX payments_open ON bills.payments (quoted_at) WHERE state IN ('paying', 'paid', 'refused');
ALTER TABLE bills.server ENABLE ROW LEVEL SECURITY;
ALTER TABLE bills.looks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bills.server, bills.looks FROM PUBLIC, anon, authenticated, service_role;

-- The open bills to look at now. The first two minutes belong to the person's own app.
-- After 30 days a person has to decide; the security watch reports them after one day.
CREATE FUNCTION bills.due() RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT b.id FROM bills.payments b LEFT JOIN bills.looks l ON l.bill = b.id
    WHERE b.state IN ('paying', 'paid', 'refused')
      AND b.quoted_at BETWEEN clock_timestamp() - interval '30 days' AND clock_timestamp() - interval '2 minutes'
      AND (l.bill IS NULL OR l.again_at <= clock_timestamp())
      -- A payment that never went out leaves nothing to finish.
      AND NOT (b.state = 'paying' AND EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.hash = b.hash AND a.state IN ('failed', 'expired')))
    ORDER BY l.again_at NULLS FIRST, b.quoted_at;
$$;

CREATE FUNCTION bills.go_on() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE address text; fresh text := gen_random_uuid()::text || gen_random_uuid()::text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bills.due()) THEN RETURN; END IF;
  UPDATE bills.server s SET ticket = sha256(convert_to(fresh, 'UTF8')), ticket_until = clock_timestamp() + interval '1 minute'
    RETURNING s.url INTO address;
  IF address IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(url := address || '/bills/finish', body := jsonb_build_object('ticket', fresh), timeout_milliseconds := 60000);
END;
$$;

-- For the payment server: takes the ticket, and answers with a few bills that are due.
-- Each is looked at again later and later, up to once an hour.
CREATE FUNCTION public.stellar_due_bills(p_ticket text) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE answer jsonb;
BEGIN
  UPDATE bills.server s SET ticket = NULL, ticket_until = NULL
    WHERE s.ticket = sha256(convert_to(p_ticket, 'UTF8')) AND s.ticket_until > clock_timestamp();
  IF NOT FOUND THEN RETURN NEXT jsonb_build_object('known', false); RETURN; END IF;
  WITH taken AS (
    INSERT INTO bills.looks AS l (bill, times, again_at)
      SELECT d.id, 1, clock_timestamp() + interval '1 minute' FROM bills.due() d(id) LIMIT 10
      ON CONFLICT (bill) DO UPDATE SET times = l.times + 1, again_at = clock_timestamp() + least(2 ^ least(l.times, 6), 60) * interval '1 minute'
      RETURNING l.bill
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'owner', b.owner)), '[]') INTO answer FROM taken t JOIN bills.payments b ON b.id = t.bill;
  RETURN NEXT jsonb_build_object('known', true, 'bills', answer);
END;
$$;

REVOKE ALL ON FUNCTION bills.due(), bills.go_on(), public.stellar_due_bills(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stellar_due_bills(text) TO service_role;

-- As before, and it reports bills that stay open, because a person has to look at them.
INSERT INTO security_watch.limits (kind, message, within, at_least) VALUES
  ('open_bills', 'bills open for more than a day, money may have to go back', '60 days', 1);
CREATE OR REPLACE FUNCTION security_watch.count_now(p_kind text, p_since timestamptz) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  -- Separate statements, so a missing table breaks only its own check.
  CASE p_kind
    WHEN 'sign_ups' THEN RETURN (SELECT count(*) FROM auth.users WHERE created_at > p_since);
    WHEN 'sign_ins' THEN RETURN (SELECT count(*) FROM auth.audit_log_entries WHERE created_at > p_since AND payload->>'action' = 'login');
    WHEN 'password_resets' THEN RETURN (SELECT count(*) FROM auth.audit_log_entries WHERE created_at > p_since AND payload->>'action' = 'user_recovery_requested');
    WHEN 'payments' THEN RETURN (SELECT count(*) FROM stellar_payments.attempts WHERE created_at > p_since);
    WHEN 'payments_one_person' THEN RETURN (SELECT coalesce(max(n), 0) FROM
      (SELECT count(*) AS n FROM stellar_payments.attempts WHERE created_at > p_since GROUP BY owner_id) AS each_person);
    WHEN 'person_searches' THEN RETURN (SELECT count(*) FROM person_search.searches WHERE at > p_since);
    WHEN 'admin_access' THEN RETURN (SELECT count(*) FROM public.user_roles WHERE role::text = 'admin');
    WHEN 'open_tables' THEN RETURN (SELECT count(*) FROM pg_catalog.pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity);
    WHEN 'open_bills' THEN RETURN (SELECT count(*) FROM bills.payments b WHERE b.quoted_at > p_since AND b.quoted_at < now() - interval '1 day'
      AND b.state IN ('paying', 'paid', 'refused')
      AND NOT (b.state = 'paying' AND EXISTS (SELECT 1 FROM stellar_payments.attempts a WHERE a.hash = b.hash AND a.state IN ('failed', 'expired'))));
  END CASE;
END;
$$;

SELECT cron.schedule('finish-bills', '* * * * *', 'SELECT bills.go_on()');
