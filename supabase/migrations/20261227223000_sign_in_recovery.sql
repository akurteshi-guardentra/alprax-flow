-- One recovery code per account, for people who lose their authenticator app.
-- Only the sign-in-recovery Edge Function may call these functions, with a
-- verified p_owner. The code itself is never stored, only its SHA-256 hash.
-- The code is random and long, so a plain hash can't be guessed back.
-- Safe to run more than once. It does not modify or delete existing rows.

CREATE SCHEMA IF NOT EXISTS sign_in_recovery;
REVOKE ALL ON SCHEMA sign_in_recovery FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS sign_in_recovery.codes (
  owner uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  made_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS sign_in_recovery.wrong_tries (
  owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS wrong_tries_owner_at ON sign_in_recovery.wrong_tries (owner, at);
ALTER TABLE sign_in_recovery.codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE sign_in_recovery.wrong_tries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sign_in_recovery.codes, sign_in_recovery.wrong_tries FROM PUBLIC, anon, authenticated, service_role;

-- Keeps a new code. The one before it stops working.
CREATE OR REPLACE FUNCTION public.recovery_code_keep(p_owner uuid, p_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO sign_in_recovery.codes (owner, hash) VALUES (p_owner, p_hash)
    ON CONFLICT (owner) DO UPDATE SET hash = excluded.hash, made_at = clock_timestamp();
$$;

-- Answers right, wrong or too_many (10 wrong ones in a day).
-- A right code keeps working until recovery_code_used, so that a failure
-- halfway through can't lock anyone out.
CREATE OR REPLACE FUNCTION public.recovery_code_check(p_owner uuid, p_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_owner IS NULL OR p_hash IS NULL THEN RAISE EXCEPTION 'Invalid check'; END IF;
  -- One at a time per account, so parallel requests can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('recovery_code:' || p_owner::text, 0));
  DELETE FROM sign_in_recovery.wrong_tries w WHERE w.owner = p_owner AND w.at < clock_timestamp() - interval '1 day';
  IF (SELECT count(*) >= 10 FROM sign_in_recovery.wrong_tries w WHERE w.owner = p_owner) THEN RETURN 'too_many'; END IF;
  IF EXISTS (SELECT 1 FROM sign_in_recovery.codes c WHERE c.owner = p_owner AND c.hash = p_hash) THEN RETURN 'right'; END IF;
  INSERT INTO sign_in_recovery.wrong_tries (owner) VALUES (p_owner);
  RETURN 'wrong';
END;
$$;

-- The code did its job. Only this exact one goes, never a newer one.
CREATE OR REPLACE FUNCTION public.recovery_code_used(p_owner uuid, p_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  DELETE FROM sign_in_recovery.codes c WHERE c.owner = p_owner AND c.hash = p_hash;
$$;

REVOKE ALL ON FUNCTION public.recovery_code_keep(uuid, text), public.recovery_code_check(uuid, text),
  public.recovery_code_used(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recovery_code_keep(uuid, text), public.recovery_code_check(uuid, text),
  public.recovery_code_used(uuid, text) TO service_role;
