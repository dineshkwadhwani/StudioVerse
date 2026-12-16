-- Existing rows must use UPDATE policies; inserting an existing key first makes
-- an authorized assignee update fail the assignment INSERT policy.
-- Transaction start timestamps can move backwards after lock waits, or repeat
-- within one transaction. Every row version must advance on each update.
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end $$;

create or replace function public.apply_writes(p_writes jsonb, p_expected jsonb default '[]'::jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  w jsonb;
  e jsonb;
  tbl text;
  pk text;
  cols text;
  sets text;
  current_version text;
  row_exists boolean;
  affected integer;
  conflict_key text;
begin
  for e in select * from jsonb_array_elements(coalesce(p_expected, '[]'::jsonb)) order by (value->>'table'), (value->>'id') loop
    tbl := e->>'table';
    pk := coalesce(e->>'pk', 'id');
    execute format(
      'select true, coalesce(to_jsonb(t)->>''updated_at'', to_jsonb(t)->>''created_at'') from public.%I t where t.%I::text = $1 for update',
      tbl, pk
    ) into row_exists, current_version using e->>'id';
    if (e->>'version') is null then
      if coalesce(row_exists, false) then
        return jsonb_build_object('ok', false, 'conflict', tbl || '/' || (e->>'id'));
      end if;
    elsif not coalesce(row_exists, false) or current_version is null
       or current_version::timestamptz <> (e->>'version')::timestamptz then
      return jsonb_build_object('ok', false, 'conflict', tbl || '/' || (e->>'id'));
    end if;
  end loop;

  -- A race inserting an absent primary key must roll back earlier writes too.
  begin
    for w in select * from jsonb_array_elements(coalesce(p_writes, '[]'::jsonb)) loop
      tbl := w->>'table';
      pk := coalesce(w->>'pk', 'id');
      if w->>'op' = 'delete' then
        execute format('delete from public.%I where %I::text = $1', tbl, pk) using w->>'id';
      else
        if w->'row'->>pk is distinct from w->>'id' then
          raise exception 'Write key does not match row key' using errcode = '22023';
        end if;
        select string_agg(quote_ident(k), ', '),
               string_agg(format('%1$I = v.%1$I', k), ', ') filter (where k <> pk)
          into cols, sets from jsonb_object_keys(w->'row') as k;
        execute format('select true from public.%I where %I::text = $1 for update', tbl, pk)
          into row_exists using w->>'id';
        if coalesce(row_exists, false) then
          execute format(
            'update public.%1$I t set %2$s from jsonb_populate_record(null::public.%1$I, $1) v where t.%3$I::text = $2',
            tbl, coalesce(sets, format('%1$I = t.%1$I', pk)), pk
          ) using w->'row', w->>'id';
        else
          execute format(
            'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) on conflict (%3$I) do nothing',
            tbl, cols, pk
          ) using w->'row';
          get diagnostics affected = row_count;
          if affected = 0 then
            conflict_key := tbl || '/' || (w->>'id');
            raise exception 'Concurrent write conflict' using errcode = 'PZ001';
          end if;
        end if;
      end if;
    end loop;
  exception when sqlstate 'PZ001' then
    return jsonb_build_object('ok', false, 'conflict', conflict_key);
  end;
  return jsonb_build_object('ok', true);
end $$;
