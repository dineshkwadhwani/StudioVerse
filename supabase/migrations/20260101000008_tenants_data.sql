-- Tenant documents carry fields beyond the typed columns (e.g. notification settings); keep them in jsonb like other tables.
alter table public.tenants add column if not exists data jsonb not null default '{}'::jsonb;
