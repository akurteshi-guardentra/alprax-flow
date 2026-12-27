-- 1. Only the backend can mark a business as verified.
-- 2. Family groups can be read. Their row rules asked each other in a circle, so
--    every read failed.
--
-- Needs 20261227110000_close_unused_browser_writes.sql, which keeps the family
-- tables read-only for users. Safe to run more than once. It does not modify or
-- delete existing rows.
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['family_groups', 'family_members'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = format('public.%I', target)::regclass
      AND polname = 'alprax_browser_insert_denied' AND NOT polpermissive)
    THEN RAISE EXCEPTION 'Close writes to % first', target; END IF;
  END LOOP;
END;
$$;

REVOKE INSERT, UPDATE ON public.business_profiles FROM PUBLIC, anon, authenticated;
GRANT INSERT (user_id, business_name, registration_number, business_type, industry),
  UPDATE (business_name, registration_number, business_type, industry)
  ON public.business_profiles TO authenticated;

-- Owner rights skip the rules of family_groups, which breaks the circle. It
-- answers only about the caller.
CREATE OR REPLACE FUNCTION public.created_family_group(p_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.family_groups g WHERE g.id = p_group AND g.creator_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.created_family_group(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.created_family_group(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Family admins can manage members" ON public.family_members;
DROP POLICY IF EXISTS "Family members can view their memberships" ON public.family_members;
CREATE POLICY "Family members can view their memberships" ON public.family_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.created_family_group(family_group_id));
