-- Storage buckets and policies, translated from storage.rules.
-- Object paths keep the Firebase layout without the leading family segment (the bucket is the family).

insert into storage.buckets (id, name, public) values
  ('profiles', 'profiles', false),
  ('tenants', 'tenants', false),
  ('assessments', 'assessments', true),
  ('programs', 'programs', true),
  ('events', 'events', true),
  ('bot-hero-packages', 'bot-hero-packages', false),
  ('promotion-packages', 'promotion-packages', false),
  ('listing-packages', 'listing-packages', false),
  ('coin-packages', 'coin-packages', true)
on conflict (id) do nothing;

-- profiles/{tenantId}/{userId}/{filename}: signed-in read, owner write.
create policy storage_profiles_read on storage.objects for select to authenticated
  using (bucket_id = 'profiles');
create policy storage_profiles_write on storage.objects for all to authenticated
  using (bucket_id = 'profiles' and (storage.foldername(name))[2] = auth.uid()::text)
  with check (bucket_id = 'profiles' and (storage.foldername(name))[2] = auth.uid()::text);

-- Signed-in read, superadmin write.
do $$
declare b text;
begin
  foreach b in array array['tenants', 'bot-hero-packages', 'promotion-packages', 'listing-packages'] loop
    execute format('create policy %I on storage.objects for select to authenticated using (bucket_id = %L)', 'storage_' || b || '_read', b);
    execute format('create policy %I on storage.objects for all to authenticated using (bucket_id = %L and app.is_superadmin()) with check (bucket_id = %L and app.is_superadmin())', 'storage_' || b || '_write', b, b);
  end loop;
end $$;

-- Public read, superadmin write.
do $$
declare b text;
begin
  foreach b in array array['assessments', 'coin-packages'] loop
    execute format('create policy %I on storage.objects for select to anon, authenticated using (bucket_id = %L)', 'storage_' || b || '_read', b);
    execute format('create policy %I on storage.objects for all to authenticated using (bucket_id = %L and app.is_superadmin()) with check (bucket_id = %L and app.is_superadmin())', 'storage_' || b || '_write', b, b);
  end loop;
end $$;

-- Public read, any signed-in write (PARITY with storage.rules for programs/events).
do $$
declare b text;
begin
  foreach b in array array['programs', 'events'] loop
    execute format('create policy %I on storage.objects for select to anon, authenticated using (bucket_id = %L)', 'storage_' || b || '_read', b);
    execute format('create policy %I on storage.objects for all to authenticated using (bucket_id = %L) with check (bucket_id = %L)', 'storage_' || b || '_write', b, b);
  end loop;
end $$;
