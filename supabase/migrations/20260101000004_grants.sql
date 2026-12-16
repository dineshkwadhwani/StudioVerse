-- Table privileges for the API roles. RLS policies remain the access gate.
-- This project's default privileges do not grant new tables to anon/authenticated.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant select on public.tenants, public.assessments, public.programs, public.events,
  public.coin_packages, public.bot_knowledge to anon;

alter default privileges in schema public grant all on tables to service_role;
