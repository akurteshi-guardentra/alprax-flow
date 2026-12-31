-- Lets a person connect their own AI assistant, so that it can read and nothing else.
--
-- An assistant never gets the person's sign-in. It gets a key that only the functions
-- below accept, and the only thing they do with it is read. No other server or table
-- knows these keys, so there is nothing an assistant could pay, change or delete.
--
-- 1. The person approves in the app: approve_assistant() gives a code that works once.
-- 2. The assistant swaps the code for a key of one hour and one to renew it.
-- 3. assistant_read() answers with what the person sees in the app, without keys,
--    account numbers, email addresses or phone numbers.
--
-- Closed until somebody opens it: update assistants.settings set open = true;
-- Setting it back to false stops every assistant at once.
--
-- Needs 20261230100000_bill_payments.sql. It does not modify or delete existing rows.

CREATE SCHEMA assistants;
REVOKE ALL ON SCHEMA assistants FROM PUBLIC, anon, authenticated;

CREATE TABLE assistants.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  open boolean NOT NULL DEFAULT false
);
INSERT INTO assistants.settings DEFAULT VALUES;

CREATE TABLE assistants.connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assistant text NOT NULL CHECK (assistant IN ('claude', 'chatgpt')),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Empty until the assistant swaps its code.
  connected_at timestamptz,
  used_at timestamptz,
  minute timestamptz,
  calls integer NOT NULL DEFAULT 0
);
-- One Claude and one ChatGPT each. Connecting again replaces the earlier one.
CREATE UNIQUE INDEX connections_one_each ON assistants.connections (owner, assistant) WHERE connected_at IS NOT NULL;
CREATE INDEX connections_owner ON assistants.connections (owner);

-- Only fingerprints: nobody who reads this table can use a key.
CREATE TABLE assistants.keys (
  fingerprint bytea PRIMARY KEY,
  connection uuid NOT NULL REFERENCES assistants.connections(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('code', 'read', 'renew')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  -- Only for a code: where it was sent, and the assistant's own secret question.
  address text,
  challenge text,
  CHECK ((kind = 'code') = (address IS NOT NULL AND challenge IS NOT NULL))
);
CREATE INDEX keys_connection ON assistants.keys (connection);

ALTER TABLE assistants.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistants.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistants.keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA assistants FROM PUBLIC, anon, authenticated, service_role;

-- Whose address this is, or null. A code goes to these addresses and nowhere else.
-- The same list is in supabase/functions/_shared/assistants.ts; a test compares them.
CREATE FUNCTION assistants.whose(p_address text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_address = 'https://claude.ai/api/mcp/auth_callback' THEN 'claude'
    WHEN p_address ~ '^https://chatgpt\.com/(connector_platform_oauth_redirect|connector/oauth/[A-Za-z0-9_-]{1,100})$' THEN 'chatgpt'
  END;
$$;

CREATE FUNCTION assistants.is_open() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT coalesce((SELECT s.open FROM assistants.settings s), false); $$;

CREATE FUNCTION assistants.fingerprint(p_key text) RETURNS bytea
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT sha256(convert_to(p_key, 'UTF8')); $$;

CREATE FUNCTION assistants.new_key(p_connection uuid, p_kind text, p_lasts interval, p_address text DEFAULT NULL, p_challenge text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE made text := 'alprax_' || p_kind || '_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
  INSERT INTO assistants.keys (fingerprint, connection, kind, expires_at, address, challenge)
    VALUES (assistants.fingerprint(made), p_connection, p_kind, clock_timestamp() + p_lasts, p_address, p_challenge);
  RETURN made;
END;
$$;

CREATE FUNCTION assistants.new_pair(p_connection uuid) RETURNS jsonb
LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('read', assistants.new_key(p_connection, 'read', interval '1 hour'),
    'renew', assistants.new_key(p_connection, 'renew', interval '30 days'), 'seconds', 3600);
$$;

-- For the signed-in person ---------------------------------------------------

-- The code to hand to the assistant. The app shows who asks before calling this.
CREATE FUNCTION public.approve_assistant(p_address text, p_challenge text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user(); who text := assistants.whose(p_address); made uuid;
BEGIN
  IF NOT assistants.is_open() THEN RAISE EXCEPTION 'Assistants are closed'; END IF;
  IF who IS NULL OR p_challenge IS NULL OR p_challenge !~ '^[A-Za-z0-9_-]{43}$' THEN RAISE EXCEPTION 'Invalid request'; END IF;
  -- An approval that was never picked up is worth nothing any more.
  DELETE FROM assistants.connections c WHERE c.owner = me AND c.connected_at IS NULL;
  INSERT INTO assistants.connections (owner, assistant) VALUES (me, who) RETURNING id INTO made;
  RETURN assistants.new_key(made, 'code', interval '5 minutes', p_address, p_challenge);
END;
$$;

CREATE FUNCTION public.my_assistants() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH me AS MATERIALIZED (SELECT person_search.signed_in_user() AS id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('assistant', c.assistant, 'connected_at', c.connected_at, 'used_at', c.used_at) ORDER BY c.assistant), '[]')
    FROM me JOIN assistants.connections c ON c.owner = me.id AND c.connected_at IS NOT NULL;
$$;

-- Without a name, all of them. Works at once: their keys go too.
CREATE FUNCTION public.disconnect_assistant(p_assistant text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid := person_search.signed_in_user();
BEGIN
  DELETE FROM assistants.connections c WHERE c.owner = me AND (p_assistant IS NULL OR c.assistant = p_assistant);
END;
$$;

-- For the assistants' server only --------------------------------------------

-- A read and a renewal key for a code, or null. Trying a code twice ends the connection.
CREATE FUNCTION public.assistant_swap_code(p_code text, p_assistant text, p_address text, p_verifier text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE k assistants.keys; c assistants.connections;
BEGIN
  IF NOT assistants.is_open() THEN RETURN NULL; END IF;
  SELECT * INTO k FROM assistants.keys x WHERE x.fingerprint = assistants.fingerprint(p_code) AND x.kind = 'code' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT c FROM assistants.connections x WHERE x.id = k.connection;
  IF k.used_at IS NOT NULL OR k.expires_at <= clock_timestamp() OR k.address IS DISTINCT FROM p_address OR c.assistant IS DISTINCT FROM p_assistant
    OR p_verifier IS NULL OR p_verifier !~ '^[A-Za-z0-9._~-]{43,128}$'
    OR k.challenge IS DISTINCT FROM rtrim(translate(encode(assistants.fingerprint(p_verifier), 'base64'), '+/', '-_'), '=')
  THEN
    DELETE FROM assistants.connections x WHERE x.id = c.id;
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant:' || c.owner, 0));
  DELETE FROM assistants.connections x WHERE x.owner = c.owner AND x.assistant = c.assistant AND x.id <> c.id;
  UPDATE assistants.keys x SET used_at = clock_timestamp() WHERE x.fingerprint = k.fingerprint;
  UPDATE assistants.connections x SET connected_at = clock_timestamp() WHERE x.id = c.id;
  RETURN assistants.new_pair(c.id);
END;
$$;

-- A new pair for a renewal key, or null. An answer can get lost on the way, so the same
-- key works again for a minute. Later it means somebody copied it: the connection ends.
CREATE FUNCTION public.assistant_renew(p_key text, p_assistant text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE k assistants.keys;
BEGIN
  IF NOT assistants.is_open() THEN RETURN jsonb_build_object('closed', true); END IF;
  SELECT x.* INTO k FROM assistants.keys x JOIN assistants.connections c ON c.id = x.connection
    WHERE x.fingerprint = assistants.fingerprint(p_key) AND x.kind = 'renew' AND c.assistant = p_assistant FOR UPDATE OF x;
  IF NOT FOUND OR k.expires_at <= clock_timestamp() THEN RETURN NULL; END IF;
  IF k.used_at < clock_timestamp() - interval '1 minute' THEN
    DELETE FROM assistants.connections c WHERE c.id = k.connection;
    RETURN NULL;
  END IF;
  UPDATE assistants.keys x SET used_at = coalesce(x.used_at, clock_timestamp()) WHERE x.fingerprint = k.fingerprint;
  DELETE FROM assistants.keys x WHERE x.connection = k.connection AND x.expires_at <= clock_timestamp();
  RETURN assistants.new_pair(k.connection);
END;
$$;

-- Asked on every request: 'ok', 'closed', 'slow_down', or null for a key that isn't valid.
CREATE FUNCTION public.assistant_check(p_key text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c assistants.connections; now_at timestamptz := clock_timestamp();
BEGIN
  IF NOT assistants.is_open() THEN RETURN 'closed'; END IF;
  SELECT x.* INTO c FROM assistants.keys k JOIN assistants.connections x ON x.id = k.connection
    WHERE k.fingerprint = assistants.fingerprint(p_key) AND k.kind = 'read' AND k.expires_at > now_at FOR UPDATE OF x;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = c.owner AND (to_jsonb(u) ->> 'banned_until')::timestamptz > now_at) THEN RETURN NULL; END IF;
  IF c.minute = date_trunc('minute', now_at) AND c.calls >= 60 THEN RETURN 'slow_down'; END IF;
  UPDATE assistants.connections x SET used_at = now_at, minute = date_trunc('minute', now_at),
    calls = CASE WHEN x.minute = date_trunc('minute', now_at) THEN x.calls + 1 ELSE 1 END WHERE x.id = c.id;
  RETURN 'ok';
END;
$$;

-- What the person may see, for a valid key. "wallet" is for the server, to look up the balance: it never passes it on.
CREATE FUNCTION public.assistant_read(p_key text, p_what text, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE me uuid; most integer := least(greatest(coalesce(p_limit, 20), 1), 100);
BEGIN
  SELECT c.owner INTO me FROM assistants.keys k JOIN assistants.connections c ON c.id = k.connection
    WHERE k.fingerprint = assistants.fingerprint(p_key) AND k.kind = 'read' AND k.expires_at > clock_timestamp() AND assistants.is_open();
  IF me IS NULL THEN RAISE EXCEPTION 'Not connected' USING ERRCODE = '42501'; END IF;
  CASE p_what
    -- As the app shows them: what the person gave at sign-up counts until they save their details.
    WHEN 'profile' THEN RETURN (SELECT jsonb_build_object(
        'name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(concat_ws(' ', u.raw_user_meta_data ->> 'first_name', u.raw_user_meta_data ->> 'last_name')), '')),
        'country', coalesce(nullif(btrim(p.country), ''), nullif(btrim(u.raw_user_meta_data ->> 'country'), '')),
        'username', (SELECT n.name FROM person_search.usernames n WHERE n.owner = me))
        FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = me);
    WHEN 'wallet' THEN RETURN (SELECT jsonb_build_object('address', a.public_key) FROM public.stellar_accounts a
        JOIN stellar_payments.wallets w ON w.owner_id = me AND w.source = a.public_key AND w.network = 'Test SDF Network ; September 2015'
        WHERE a.user_id = me ORDER BY a.is_primary DESC NULLS LAST, a.created_at DESC LIMIT 1);
    WHEN 'people' THEN RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('name', l.recipient_name, 'country', l.country, 'last_sent_at', l.last_sent_at) ORDER BY l.created_at DESC), '[]')
        FROM (SELECT * FROM public.favorite_recipients f WHERE f.user_id = me ORDER BY f.created_at DESC LIMIT most) l);
    WHEN 'payments' THEN RETURN (
      WITH mine AS MATERIALIZED (SELECT w.network, w.source FROM stellar_payments.wallets w WHERE w.owner_id = me),
      latest AS (
        SELECT a.* FROM stellar_payments.attempts a
          WHERE a.asset LIKE 'EUR:%' AND (a.owner_id = me OR (a.state = 'confirmed' AND EXISTS (SELECT 1 FROM mine m WHERE m.network = a.network AND m.source = a.destination)))
          ORDER BY a.created_at DESC LIMIT most)
      SELECT coalesce(jsonb_agg(jsonb_build_object('at', l.created_at,
          'kind', CASE WHEN b.id IS NOT NULL THEN 'bill' WHEN l.owner_id = me THEN 'sent' ELSE 'received' END,
          'euros', (round(l.amount_stroops / 10000000.0, 2))::text,
          'person', CASE WHEN b.id IS NULL THEN account_service.short_name(CASE WHEN l.owner_id = me THEN account_service.address_owner(l.network, l.destination) ELSE l.owner_id END) END,
          'state', CASE WHEN b.state IN ('refused', 'returned') THEN b.state
            ELSE CASE l.state WHEN 'confirmed' THEN 'arrived' WHEN 'reserved' THEN 'on its way' ELSE 'not sent' END END,
          'bill', CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('for', k.kind, 'country', k.country, 'month', b.period, 'company_confirmed', b.state = 'confirmed') END
        ) ORDER BY l.created_at DESC), '[]')
      FROM latest l LEFT JOIN bills.payments b ON b.owner = me AND l.owner_id = me AND b.hash = l.hash LEFT JOIN bills.companies k ON k.id = b.company);
    ELSE RAISE EXCEPTION 'Unknown question';
  END CASE;
END;
$$;

-- A new password ends every connection, like the other sign-ins. A problem here must never stop the change.
CREATE FUNCTION assistants.on_new_password() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  DELETE FROM assistants.connections c WHERE c.owner = NEW.id;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Assistants not disconnected: %', SQLSTATE;
  RETURN NULL;
END;
$$;
CREATE TRIGGER alprax_assistants_on_new_password AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW WHEN (NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password) EXECUTE FUNCTION assistants.on_new_password();

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'assistants' OR (n.nspname = 'public' AND p.proname IN ('approve_assistant', 'my_assistants', 'disconnect_assistant',
      'assistant_swap_code', 'assistant_renew', 'assistant_check', 'assistant_read'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    IF f::text LIKE 'assistant\_%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    ELSIF f::text NOT LIKE 'assistants.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f); END IF;
  END LOOP;
END;
$$;
