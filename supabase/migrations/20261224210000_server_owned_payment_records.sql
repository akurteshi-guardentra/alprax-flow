-- Payment records are written only by the backend.
--
-- 1. orders, payment_intents and funding_transactions become read-only for
--    browser roles. Existing SELECT policies and service_role access are kept.
-- 2. record_order_payment() applies provider evidence to an order atomically.
--    The confirm-payment function depends on it, so apply this file first.
--
-- Safe to run more than once. It does not modify or delete existing rows.

DO $$
DECLARE target text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;
  FOREACH target IN ARRAY ARRAY['orders','payment_intents','funding_transactions'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=target
      AND (pg_has_role('anon',c.relowner,'USAGE') OR pg_has_role('authenticated',c.relowner,'USAGE')))
    THEN RAISE EXCEPTION 'Browser table ownership requires reconciliation'; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    -- Restrictive policies keep writes closed even if a grant or a permissive
    -- policy is added back later.
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_insert_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_update_denied ON public.%I', target);
    EXECUTE format('DROP POLICY IF EXISTS alprax_browser_delete_denied ON public.%I', target);
    EXECUTE format('CREATE POLICY alprax_browser_insert_denied ON public.%I AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_update_denied ON public.%I AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false)', target);
    EXECUTE format('CREATE POLICY alprax_browser_delete_denied ON public.%I AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (false)', target);
    -- RLS does not cover these, so stop if a role membership still grants them.
    IF has_table_privilege('anon', format('public.%I', target), 'TRUNCATE')
      OR has_table_privilege('authenticated', format('public.%I', target), 'TRUNCATE')
      OR has_table_privilege('anon', format('public.%I', target), 'TRIGGER')
      OR has_table_privilege('authenticated', format('public.%I', target), 'TRIGGER')
      OR has_any_column_privilege('anon', format('public.%I', target), 'REFERENCES')
      OR has_any_column_privilege('authenticated', format('public.%I', target), 'REFERENCES')
    THEN RAISE EXCEPTION 'Inherited browser privileges require reconciliation'; END IF;
  END LOOP;
END;
$$;

DROP POLICY IF EXISTS "Users can create their own orders" ON public.orders;
DROP POLICY IF EXISTS "Users can update their own orders" ON public.orders;
DROP POLICY IF EXISTS "System can manage orders" ON public.orders;
DROP POLICY IF EXISTS "Users can insert their own payment intents" ON public.payment_intents;
DROP POLICY IF EXISTS "Users can update their own payment intents" ON public.payment_intents;
DROP POLICY IF EXISTS "Users can insert their own funding transactions" ON public.funding_transactions;
DROP POLICY IF EXISTS "Users can update their own funding transactions" ON public.funding_transactions;

-- One funding record per payment. This fails, changing nothing, if duplicates
-- already exist; those need a person to look at them.
CREATE UNIQUE INDEX IF NOT EXISTS funding_transactions_one_per_payment_intent
  ON public.funding_transactions (payment_intent_id) WHERE payment_intent_id IS NOT NULL;

-- p_* values describing the payment must come from the provider's API, never
-- from a request body. Returns the order's status after the call.
CREATE OR REPLACE FUNCTION public.record_order_payment(
  p_order uuid, p_owner uuid, p_provider text, p_amount bigint, p_received bigint,
  p_currency text, p_status text, p_method text
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
DECLARE
  o public.orders%ROWTYPE;
  pi public.payment_intents%ROWTYPE;
  f public.funding_transactions%ROWTYPE;
  next_status text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND
    OR o.user_id IS DISTINCT FROM p_owner
    OR o.stripe_session_id IS DISTINCT FROM p_provider
    OR o.amount::bigint IS DISTINCT FROM p_amount
    OR lower(o.currency) IS DISTINCT FROM p_currency
    OR p_owner IS NULL OR p_provider IS NULL OR p_currency IS NULL OR p_amount IS NULL OR p_amount <= 0
  THEN RAISE EXCEPTION 'Payment does not match order'; END IF;

  next_status := CASE p_status
    WHEN 'succeeded' THEN 'paid'
    WHEN 'canceled' THEN 'canceled'
    WHEN 'processing' THEN 'processing'
    WHEN 'requires_payment_method' THEN 'payment_failed'
    ELSE 'pending' END;

  IF next_status <> 'paid' THEN
    -- A late or repeated call must not undo a completed payment.
    IF o.status = 'paid' AND EXISTS (
      SELECT 1 FROM public.funding_transactions x JOIN public.payment_intents y ON y.id = x.payment_intent_id
      WHERE y.stripe_payment_intent_id = p_provider AND x.user_id = p_owner)
    THEN RETURN o.status; END IF;
    UPDATE public.orders SET status = next_status, updated_at = now() WHERE id = o.id;
    RETURN next_status;
  END IF;

  -- Funding is recorded in USD, so only a fully received USD payment qualifies.
  IF p_received IS DISTINCT FROM p_amount OR p_currency <> 'usd'
  THEN RAISE EXCEPTION 'Payment cannot be recorded as funding'; END IF;

  INSERT INTO public.payment_intents (user_id, stripe_payment_intent_id, amount, currency, status)
    VALUES (p_owner, p_provider, p_amount, p_currency, 'succeeded')
    ON CONFLICT (stripe_payment_intent_id) DO NOTHING;
  SELECT * INTO pi FROM public.payment_intents WHERE stripe_payment_intent_id = p_provider FOR UPDATE;
  IF pi.user_id IS DISTINCT FROM p_owner OR pi.amount::bigint IS DISTINCT FROM p_amount
    OR lower(pi.currency) IS DISTINCT FROM p_currency
  THEN RAISE EXCEPTION 'Existing payment record requires reconciliation'; END IF;
  UPDATE public.payment_intents SET status = 'succeeded', updated_at = now()
    WHERE id = pi.id AND status IS DISTINCT FROM 'succeeded';

  -- The wallet has not been credited yet, so this is not a completed deposit.
  INSERT INTO public.funding_transactions (user_id, payment_intent_id, amount_usd, status)
    VALUES (p_owner, pi.id, p_amount / 100.0, 'pending_settlement')
    ON CONFLICT (payment_intent_id) WHERE payment_intent_id IS NOT NULL DO NOTHING;
  SELECT * INTO f FROM public.funding_transactions WHERE payment_intent_id = pi.id;
  IF f.user_id IS DISTINCT FROM p_owner OR f.amount_usd IS DISTINCT FROM p_amount / 100.0
  THEN RAISE EXCEPTION 'Existing funding record requires reconciliation'; END IF;

  UPDATE public.orders SET status = 'paid', payment_method = coalesce(p_method, payment_method, 'card'), updated_at = now()
    WHERE id = o.id AND status IS DISTINCT FROM 'paid';
  RETURN 'paid';
END;
$$;
REVOKE ALL ON FUNCTION public.record_order_payment(uuid,uuid,text,bigint,bigint,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_order_payment(uuid,uuid,text,bigint,bigint,text,text,text) TO service_role;
