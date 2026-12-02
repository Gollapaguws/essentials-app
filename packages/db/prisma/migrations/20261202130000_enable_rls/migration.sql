-- Defence in depth for the Supabase REST surface.
--
-- nginx proxies /supabase/ to the Supabase API, whose PostgREST component
-- exposes the `public` schema to the `anon` and `authenticated` roles. Today
-- neither role holds a table grant, so nothing is readable — but that is a
-- single `GRANT` away from exposing every customer row, and Supabase's own
-- guidance assumes RLS is on.
--
-- Prisma connects as the table owner, and the owner bypasses RLS unless FORCE
-- ROW LEVEL SECURITY is set, so the application is unaffected. Do not add
-- FORCE here: it would apply the (empty) policies to Prisma too.
--
-- Policy-less RLS is default-deny for every non-owner role. Add explicit
-- policies before granting any table to anon/authenticated.
--
-- Idempotent: it skips tables that already have RLS and runs in `migrate deploy`.
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target.relname);
  END LOOP;
END
$$;
