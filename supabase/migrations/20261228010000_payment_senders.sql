-- Who sent the money you received, for History and receipts.
--
-- The caller gets the same short name find_person shows ("Lena H."), and only for
-- confirmed payments to a wallet they proved is theirs. No address, email or id.
--
-- Needs 20261227150000_messages_notices_and_account.sql. It does not modify or
-- delete existing rows.

CREATE INDEX attempts_received ON stellar_payments.attempts (network, destination, created_at DESC) WHERE state = 'confirmed';

CREATE FUNCTION public.my_payment_senders() RETURNS TABLE (hash text, person text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH me AS MATERIALIZED (SELECT person_search.signed_in_user() AS id),
  latest AS (
    SELECT a.hash, a.owner_id FROM me
      JOIN stellar_payments.wallets w ON w.owner_id = me.id
      JOIN stellar_payments.attempts a ON a.network = w.network AND a.destination = w.source AND a.state = 'confirmed'
      WHERE a.owner_id <> me.id
      ORDER BY a.created_at DESC LIMIT 200), -- As many as History reads.
  senders AS (
    SELECT s.owner_id, account_service.short_name(s.owner_id) AS person FROM (SELECT DISTINCT l.owner_id FROM latest l) s)
  SELECT l.hash, s.person FROM latest l JOIN senders s USING (owner_id) WHERE s.person IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.my_payment_senders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_payment_senders() TO authenticated;
