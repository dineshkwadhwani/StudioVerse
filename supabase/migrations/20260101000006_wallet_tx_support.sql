-- Phase 5: atomic multi-document writes, treasury wallets, and Firestore-parity wallet policies.

-- Tenant treasury wallets have no user account (legacy owner id was a placeholder).
alter table public.wallets alter column user_id drop not null;
alter table public.wallet_transactions alter column user_id drop not null;

-- Parity with firestore.rules: owners / superadmin / owning company may write wallets; any signed-in user
-- may create wallets and ledger rows. Server handlers (service role) cover cross-user movements.
-- Harden in Phase 7 by moving these mutations behind dedicated RPCs.
create policy wallets_insert on public.wallets for insert to authenticated with check (true);
create policy wallets_update on public.wallets for update to authenticated
  using (
    app.is_superadmin()
    or user_id = auth.uid()
    or (app.is_company() and exists (
          select 1 from public.users u where u.id = wallets.user_id and u.associated_company_id = auth.uid()))
  )
  with check (true);
create policy wallet_tx_insert on public.wallet_transactions for insert to authenticated with check (true);
create policy wallet_tx_update on public.wallet_transactions for update to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

-- Applies a set of upserts/deletes atomically, optionally guarding on row versions (optimistic concurrency).
--   p_writes:   [{ "table": "wallets", "op": "upsert"|"delete", "pk": "id", "id": "...", "row": {...} }]
--   p_expected: [{ "table": "wallets", "pk": "id", "id": "...", "version": "<updated_at or null if absent>" }]
-- Runs as the caller, so RLS applies. Returns { "ok": true } or { "ok": false, "conflict": "<table>/<id>" }.
create or replace function public.apply_writes(p_writes jsonb, p_expected jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  w jsonb;
  e jsonb;
  tbl text;
  pk text;
  cols text;
  sets text;
  current_version text;
  found boolean;
begin
  for e in select * from jsonb_array_elements(coalesce(p_expected, '[]'::jsonb)) order by (value->>'table'), (value->>'id') loop
    tbl := e->>'table';
    pk := coalesce(e->>'pk', 'id');
    execute format(
      'select true, coalesce(to_jsonb(t)->>''updated_at'', to_jsonb(t)->>''created_at'') from public.%I t where t.%I::text = $1 for update',
      tbl, pk
    ) into found, current_version using e->>'id';
    found := coalesce(found, false);

    if (e->>'version') is null then
      if found then return jsonb_build_object('ok', false, 'conflict', tbl || '/' || (e->>'id')); end if;
    else
      if not found or (current_version is null) or current_version::timestamptz <> (e->>'version')::timestamptz then
        return jsonb_build_object('ok', false, 'conflict', tbl || '/' || (e->>'id'));
      end if;
    end if;
  end loop;

  for w in select * from jsonb_array_elements(coalesce(p_writes, '[]'::jsonb)) loop
    tbl := w->>'table';
    pk := coalesce(w->>'pk', 'id');

    if w->>'op' = 'delete' then
      execute format('delete from public.%I where %I::text = $1', tbl, pk) using w->>'id';
    else
      select string_agg(quote_ident(k), ', '), string_agg(format('%1$I = excluded.%1$I', k), ', ') filter (where k <> pk)
        into cols, sets
        from jsonb_object_keys(w->'row') as k;

      execute format(
        'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) on conflict (%3$I) do update set %4$s',
        tbl, cols, pk, coalesce(sets, format('%1$I = excluded.%1$I', pk))
      ) using w->'row';
    end if;
  end loop;

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.apply_writes(jsonb, jsonb) to authenticated, service_role;
