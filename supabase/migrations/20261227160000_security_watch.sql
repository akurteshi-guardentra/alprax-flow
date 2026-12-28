-- Looks for unusual activity every five minutes and sends a short alert.
--
-- Alerts hold only a kind and a count, never a name, address or amount. They go to the
-- webhook stored in Vault as 'security_alert_webhook' (Slack's format). Without one they
-- are only recorded, and those of the last day are sent once the webhook exists.
--
-- The limits below are starting values. Change the live ones in security_watch.limits.
--
-- Needs Vault, 20261225090000_stellar_payments.sql and
-- 20261225120000_find_person.sql. Safe to run more than once, and keeps changed limits.

-- Not CREATE EXTENSION IF NOT EXISTS: on a project that has pg_cron, Supabase's own hook
-- fails on that line even though there is nothing to create.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    CREATE EXTENSION pg_cron WITH SCHEMA pg_catalog;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    CREATE EXTENSION pg_net WITH SCHEMA extensions;
  END IF;
END;
$$;

CREATE SCHEMA IF NOT EXISTS security_watch;
REVOKE ALL ON SCHEMA security_watch FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS security_watch.limits (
  kind text PRIMARY KEY,
  message text NOT NULL,
  within interval, -- Empty: counts what is there now, whatever its age.
  at_least integer NOT NULL CHECK (at_least > 0)
);
CREATE TABLE IF NOT EXISTS security_watch.alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL REFERENCES security_watch.limits(kind),
  seen integer NOT NULL,
  raised_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
ALTER TABLE security_watch.limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_watch.alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA security_watch FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO security_watch.limits (kind, message, within, at_least) VALUES
  ('sign_ups', 'new accounts in 15 minutes', '15 minutes', 5),
  ('sign_ins', 'sign-ins in 15 minutes', '15 minutes', 60),
  ('password_resets', 'password resets requested in an hour', '1 hour', 10),
  ('payments', 'payments started in 15 minutes', '15 minutes', 40),
  ('payments_one_person', 'payments started by one person in 15 minutes', '15 minutes', 20),
  ('person_searches', 'searches for people in an hour', '1 hour', 100),
  ('admin_access', 'accounts with admin access', NULL, 1),
  ('open_tables', 'database tables without access rules', NULL, 1)
ON CONFLICT (kind) DO NOTHING;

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
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION security_watch.check_now() RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE rule security_watch.limits; found bigint; webhook text; waiting record;
BEGIN
  FOR rule IN SELECT * FROM security_watch.limits LOOP
    -- One broken check must not stop the others, and must not stay silent.
    BEGIN
      found := security_watch.count_now(rule.kind, now() - rule.within);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Security check % failed: %', rule.kind, SQLERRM;
      CONTINUE;
    END;
    -- The same kind is reported again after six hours if it goes on.
    IF found >= rule.at_least AND NOT EXISTS (SELECT 1 FROM security_watch.alerts a
      WHERE a.kind = rule.kind AND a.raised_at > now() - interval '6 hours')
    THEN INSERT INTO security_watch.alerts (kind, seen) VALUES (rule.kind, found); END IF;
  END LOOP;

  SELECT decrypted_secret INTO webhook FROM vault.decrypted_secrets WHERE name = 'security_alert_webhook';
  IF webhook IS NULL THEN RETURN; END IF;
  FOR waiting IN SELECT a.id, a.seen, a.raised_at, l.message FROM security_watch.alerts a JOIN security_watch.limits l USING (kind)
    WHERE a.sent_at IS NULL AND a.raised_at > now() - interval '1 day' ORDER BY a.id
  LOOP
    PERFORM net.http_post(url := webhook, body := jsonb_build_object('text',
      format('Alprax security alert: %s: %s (%s UTC).', waiting.message, waiting.seen, to_char(waiting.raised_at AT TIME ZONE 'UTC', 'DD Mon HH24:MI'))));
    UPDATE security_watch.alerts SET sent_at = now() WHERE id = waiting.id;
  END LOOP;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA security_watch FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule('security-watch', '*/5 * * * *', 'SELECT security_watch.check_now()');
