-- my_notices also says whether the caller's payments changed, so that an open
-- app asks one small question a minute and reads the ledger only after a change.
--
-- 'payments' is a fingerprint of the caller's newest finished payments, sent and
-- received. It changes when one is added and tells nothing else. Apps that don't
-- know it ignore it.
--
-- Needs 20261227150000_messages_notices_and_account.sql. The indexes that keep it
-- fast come with 20261227171000 and 20261228010000. Safe to run more than once. It
-- does not modify or delete rows.

CREATE OR REPLACE FUNCTION account_service.payment_news(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  -- A payment finishes within minutes, so one that finishes late is still among the newest.
  WITH newest AS (
    (SELECT a.id, a.state FROM stellar_payments.attempts a
      WHERE a.owner_id = p_user AND a.state <> 'reserved' ORDER BY a.created_at DESC LIMIT 20)
    UNION
    -- Each wallet by itself, so that the index gives the newest without reading them all.
    (SELECT r.id, r.state FROM stellar_payments.wallets w CROSS JOIN LATERAL (
      SELECT a.id, a.state FROM stellar_payments.attempts a
        WHERE a.network = w.network AND a.destination = w.source AND a.state = 'confirmed'
        ORDER BY a.created_at DESC LIMIT 20) r
      WHERE w.owner_id = p_user))
  SELECT coalesce(md5(string_agg(n.id::text || n.state, ',' ORDER BY n.id)), '') FROM newest n;
$$;
REVOKE ALL ON FUNCTION account_service.payment_news(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_notices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  RETURN jsonb_build_object(
    'unread', (SELECT count(*) FROM account_service.notices n WHERE n.owner = me AND n.read_at IS NULL),
    'off', (SELECT coalesce(jsonb_agg(o.kind ORDER BY o.kind), '[]') FROM account_service.notices_off o WHERE o.owner = me),
    'notices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'person', l.person, 'at', l.at, 'new', l.read_at IS NULL) ORDER BY l.at DESC), '[]')
      FROM (SELECT * FROM account_service.notices n WHERE n.owner = me ORDER BY n.at DESC LIMIT 30) l),
    'payments', account_service.payment_news(me));
END;
$$;
REVOKE ALL ON FUNCTION public.my_notices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_notices() TO authenticated;
