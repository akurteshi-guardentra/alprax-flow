-- Other people see this name before they send money, so it must be readable and
-- must not pass for Alprax itself. Safe to repeat. Names saved earlier stay.
CREATE OR REPLACE FUNCTION public.clean_profile_name() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE look text;
BEGIN
  IF NEW.full_name IS NULL OR (TG_OP = 'UPDATE' AND NEW.full_name IS NOT DISTINCT FROM OLD.full_name) THEN RETURN NEW; END IF;
  -- Characters nobody can see, among them the ones that turn the reading direction around.
  NEW.full_name := regexp_replace(left(NEW.full_name, 1000), '[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]', '', 'g');
  NEW.full_name := nullif(btrim(left(btrim(regexp_replace(NEW.full_name, '[\u0001-\u0020\u007f-\u00a0\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g')), 100)), '');
  -- The same without accents, and with Cyrillic and Greek letters that look like ours.
  look := regexp_replace(lower(normalize(NEW.full_name, NFKD)), '[\u0300-\u036f]', '', 'g');
  look := translate(look, 'агрхαρχ1|!Ӏӏι', 'arpxapxllllll');
  look := regexp_replace(look, '[^a-z]', '', 'g');
  IF look LIKE '%alprax%' THEN RAISE EXCEPTION 'Name not allowed' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clean_profile_name() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clean_profile_name ON public.profiles;
CREATE TRIGGER clean_profile_name BEFORE INSERT OR UPDATE OF full_name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.clean_profile_name();
