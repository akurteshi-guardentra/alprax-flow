-- Every account gets a profile row.
--
-- The app reads and updates public.profiles but never inserts into it, so a
-- user without a row cannot open their details or finish account setup.
--
-- 1. A trigger adds the row when the user is created.
-- 2. Users who are missing a row get an empty one with the column defaults.
--
-- Safe to run more than once. It does not modify or delete existing rows.

-- SECURITY DEFINER, because the auth service that inserts the user has no
-- rights on public.profiles. Nothing is copied from the sign-up metadata, which
-- the person signing up controls.
CREATE OR REPLACE FUNCTION public.create_profile_for_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO public.profiles (id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.create_profile_for_new_user() FROM PUBLIC, anon, authenticated;

-- The name sorts last, so if the database already has a trigger that fills in
-- a profile, that one runs first and this one does nothing.
DROP TRIGGER IF EXISTS zz_create_profile_for_new_user ON auth.users;
CREATE TRIGGER zz_create_profile_for_new_user
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.create_profile_for_new_user();

INSERT INTO public.profiles (id)
SELECT u.id FROM auth.users u
WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
ON CONFLICT DO NOTHING;
