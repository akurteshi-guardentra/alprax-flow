-- One random wallet key per person, kept only in locked form.
--
-- The key that opens someone's wallet used to be calculated from WALLET_MASTER_KEY,
-- so that secret could never be replaced. Now it is random and stored here, locked
-- with a numbered lock key that only the wallet-encryption-key Edge Function holds.
-- Without a lock key these rows open nothing. See docs/HOSTING.md, "Wallet keys".
--
-- Only that function may call the functions below, with a verified p_owner.
-- It does not modify or delete existing rows.

CREATE SCHEMA wallet_keys;
REVOKE ALL ON SCHEMA wallet_keys FROM PUBLIC, anon, authenticated, service_role;

-- The emergency stop. While it is off nobody gets a wallet key, so nobody can sign.
CREATE TABLE wallet_keys.settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  open boolean NOT NULL DEFAULT true
);
INSERT INTO wallet_keys.settings DEFAULT VALUES;

-- Recognises each lock key without giving it away, so that a wrong or missing
-- secret stops the function before it locks anything with it.
CREATE TABLE wallet_keys.locks (
  version integer PRIMARY KEY CHECK (version > 0),
  mark text NOT NULL CHECK (mark ~ '^[0-9a-f]{64}$'),
  first_used timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE wallet_keys.keys (
  owner uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  version integer NOT NULL REFERENCES wallet_keys.locks(version),
  locked text NOT NULL CHECK (locked ~ '^[A-Za-z0-9+/]{80}$'),
  made_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX keys_version ON wallet_keys.keys (version);
-- Whose key was handed out and when, for 90 days: after a break-in this shows who is affected.
CREATE TABLE wallet_keys.openings (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openings_at ON wallet_keys.openings (at);
CREATE INDEX openings_owner ON wallet_keys.openings (owner, at);

ALTER TABLE wallet_keys.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_keys.locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_keys.keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_keys.openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA wallet_keys FROM PUBLIC, anon, authenticated, service_role;

-- p_marks holds every lock key the function has, as {"1": "<mark>"}.
-- has_wallet says that a wallet may still depend on the calculated key.
CREATE FUNCTION public.wallet_key_open(p_owner uuid, p_marks jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE found wallet_keys.keys;
BEGIN
  IF p_owner IS NULL OR p_marks IS NULL OR p_marks = '{}' THEN RAISE EXCEPTION 'Invalid request'; END IF;
  IF NOT (SELECT s.open FROM wallet_keys.settings s) THEN RETURN jsonb_build_object('stopped', true); END IF;
  INSERT INTO wallet_keys.locks (version, mark) SELECT m.key::integer, m.value FROM jsonb_each_text(p_marks) m
    WHERE NOT EXISTS (SELECT 1 FROM wallet_keys.locks l WHERE l.version = m.key::integer) ON CONFLICT DO NOTHING;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(p_marks) m JOIN wallet_keys.locks l ON l.version = m.key::integer WHERE l.mark <> m.value)
  THEN RAISE EXCEPTION 'A lock key has changed'; END IF;
  -- Going back to an older lock key would undo a replacement.
  IF NOT p_marks ? (SELECT max(l.version)::text FROM wallet_keys.locks l) THEN RAISE EXCEPTION 'The newest lock key is missing'; END IF;

  DELETE FROM wallet_keys.openings o WHERE o.at < clock_timestamp() - interval '90 days';
  INSERT INTO wallet_keys.openings (owner) VALUES (p_owner);
  SELECT * INTO found FROM wallet_keys.keys k WHERE k.owner = p_owner;
  RETURN jsonb_build_object('version', found.version, 'locked', found.locked,
    'has_wallet', EXISTS (SELECT 1 FROM public.stellar_accounts a WHERE a.user_id = p_owner));
END;
$$;

-- Keeps a first key, or the same key under a newer lock. p_was is the locked form
-- it replaces. Always answers with what is stored, which two requests at the same
-- time must both use.
CREATE FUNCTION public.wallet_key_keep(p_owner uuid, p_was text, p_version integer, p_locked text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_was IS NULL THEN
    INSERT INTO wallet_keys.keys (owner, version, locked) VALUES (p_owner, p_version, p_locked) ON CONFLICT (owner) DO NOTHING;
  ELSE
    UPDATE wallet_keys.keys k SET version = p_version, locked = p_locked
      WHERE k.owner = p_owner AND k.locked = p_was AND k.version < p_version;
  END IF;
  RETURN (SELECT jsonb_build_object('version', k.version, 'locked', k.locked) FROM wallet_keys.keys k WHERE k.owner = p_owner);
END;
$$;

-- What still has to move to lock p_version: people whose wallet depends on the
-- calculated key (locked is null), and keys under an older lock.
CREATE FUNCTION public.wallet_keys_waiting(p_version integer, p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(w)), '[]') FROM (
    (SELECT DISTINCT a.user_id AS owner, NULL::integer AS version, NULL::text AS locked
      FROM public.stellar_accounts a JOIN auth.users u ON u.id = a.user_id
      WHERE NOT EXISTS (SELECT 1 FROM wallet_keys.keys k WHERE k.owner = a.user_id) LIMIT p_limit)
    UNION ALL
    (SELECT k.owner, k.version, k.locked FROM wallet_keys.keys k WHERE k.version < p_version LIMIT p_limit)
    LIMIT p_limit) w;
$$;

REVOKE ALL ON FUNCTION public.wallet_key_open(uuid, jsonb), public.wallet_key_keep(uuid, text, integer, text),
  public.wallet_keys_waiting(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_key_open(uuid, jsonb), public.wallet_key_keep(uuid, text, integer, text),
  public.wallet_keys_waiting(integer, integer) TO service_role;
