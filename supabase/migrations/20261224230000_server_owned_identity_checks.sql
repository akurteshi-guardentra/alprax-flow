-- Identity-check results are written only by the backend.
--
-- 1. kyc_verifications becomes read-only for browser roles. Existing SELECT
--    policies and service_role access are kept.
-- 2. A user can still edit their own profile, but not its identity-check fields.
--
-- Safe to run more than once. It does not modify or delete existing rows.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser role bypass requires reconciliation'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.kyc_verifications'::regclass
    AND (pg_has_role('anon',c.relowner,'USAGE') OR pg_has_role('authenticated',c.relowner,'USAGE')))
  THEN RAISE EXCEPTION 'Browser table ownership requires reconciliation'; END IF;
END;
$$;

ALTER TABLE public.kyc_verifications ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.kyc_verifications FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Users can insert own KYC records" ON public.kyc_verifications;
DROP POLICY IF EXISTS "Users can update own KYC records" ON public.kyc_verifications;

-- Restrictive policies keep writes closed even if a grant or a permissive
-- policy is added back later.
DROP POLICY IF EXISTS alprax_browser_insert_denied ON public.kyc_verifications;
DROP POLICY IF EXISTS alprax_browser_update_denied ON public.kyc_verifications;
DROP POLICY IF EXISTS alprax_browser_delete_denied ON public.kyc_verifications;
CREATE POLICY alprax_browser_insert_denied ON public.kyc_verifications
  AS RESTRICTIVE FOR INSERT TO anon, authenticated WITH CHECK (false);
CREATE POLICY alprax_browser_update_denied ON public.kyc_verifications
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY alprax_browser_delete_denied ON public.kyc_verifications
  AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (false);

-- SECURITY INVOKER, so current_user is the role that runs the statement.
CREATE OR REPLACE FUNCTION public.protect_profile_identity_fields() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.kyc_verified_at IS NOT NULL OR coalesce(NEW.kyc_level, 'basic') NOT IN ('basic', 'pending')
    THEN RAISE EXCEPTION 'Identity fields are set by the backend' USING ERRCODE = '42501'; END IF;
  ELSIF NEW.kyc_level IS DISTINCT FROM OLD.kyc_level OR NEW.kyc_verified_at IS DISTINCT FROM OLD.kyc_verified_at
  THEN RAISE EXCEPTION 'Identity fields are set by the backend' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$$;

-- The name sorts last among BEFORE triggers, so it checks the final row.
DROP TRIGGER IF EXISTS zz_protect_profile_identity_fields ON public.profiles;
CREATE TRIGGER zz_protect_profile_identity_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_identity_fields();
