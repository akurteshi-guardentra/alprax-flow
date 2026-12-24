-- Local review candidate only: not a migration or authorization to apply live.
-- One atomic statement; exceptions undo every revoke. No RLS, trigger, role or CRUD changes.
-- Explicit service grants survive. Service rights obtained only through PUBLIC may decrease.
DO $$
DECLARE
  target text;
  browser text;
  target_oid oid;
  service_oid oid;
  preserved_before jsonb;
  preserved_after jsonb;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role')) <> 3
  THEN RAISE EXCEPTION 'Required account roles missing'; END IF;
  SELECT oid INTO service_oid FROM pg_catalog.pg_roles WHERE rolname='service_role';
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Browser bypass requires reconciliation'; END IF;
  -- Validate both relations before revoking either one's privileges.
  FOREACH target IN ARRAY ARRAY['profiles','stellar_accounts'] LOOP
    SELECT c.oid INTO target_oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=target AND c.relkind='r';
    IF target_oid IS NULL THEN RAISE EXCEPTION 'Required account table missing or unsupported'; END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid=target_oid
      AND (pg_has_role('anon',relowner,'USAGE') OR pg_has_role('authenticated',relowner,'USAGE')))
    THEN RAISE EXCEPTION 'Browser ownership requires reconciliation'; END IF;
  END LOOP;

  -- Preserve non-administrative table ACLs and explicit service entries, including grant options and grantors.
  SELECT jsonb_agg(to_jsonb(a) ORDER BY a.relname,a.grantee,a.grantor,a.privilege_type,a.is_grantable)
    INTO preserved_before FROM (
      SELECT c.relname,x.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x
      WHERE n.nspname='public' AND c.relname IN ('profiles','stellar_accounts')
        AND (x.grantee=service_oid OR x.privilege_type NOT IN ('TRUNCATE','TRIGGER','REFERENCES'))
    ) a;
  FOREACH target IN ARRAY ARRAY['profiles','stellar_accounts'] LOOP
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM PUBLIC, anon, authenticated RESTRICT',target);
    FOREACH browser IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(browser,format('public.%I',target),'TRUNCATE')
        OR has_table_privilege(browser,format('public.%I',target),'TRIGGER')
        OR has_any_column_privilege(browser,format('public.%I',target),'REFERENCES')
      THEN RAISE EXCEPTION 'Residual browser administrative privileges require reconciliation'; END IF;
    END LOOP;
  END LOOP;
  SELECT jsonb_agg(to_jsonb(a) ORDER BY a.relname,a.grantee,a.grantor,a.privilege_type,a.is_grantable)
    INTO preserved_after FROM (
      SELECT c.relname,x.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x
      WHERE n.nspname='public' AND c.relname IN ('profiles','stellar_accounts')
        AND (x.grantee=service_oid OR x.privilege_type NOT IN ('TRUNCATE','TRIGGER','REFERENCES'))
    ) a;
  IF preserved_before IS DISTINCT FROM preserved_after
  THEN RAISE EXCEPTION 'Preserved account privileges changed'; END IF;
END;
$$;
