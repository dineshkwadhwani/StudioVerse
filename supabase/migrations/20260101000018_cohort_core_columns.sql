-- Validate before casting; legacy member IDs may identify users or invitations.
do $$
declare invalid boolean;
begin
  select exists (
    select 1 from public.cohorts c
    cross join unnest(array['name','status','companyId','professionalId','createdByUserId','createdByRole']) k
    where c.data ? k and jsonb_typeof(c.data->k) not in ('string', 'null')
  ) or exists (
    select 1 from public.cohorts
    where data ? 'memberCount' and jsonb_typeof(data->'memberCount') not in ('number', 'null')
  ) or exists (
    select 1 from public.cohort_members
    where (data ? 'individualUserId' and jsonb_typeof(data->'individualUserId') not in ('string', 'null'))
       or (data ? 'addedAt' and jsonb_typeof(data->'addedAt') not in ('string', 'null'))
  ) into invalid;
  if invalid then
    raise exception 'Unexpected cohort JSON value type';
  end if;
end $$;

alter table public.cohorts
  add column name text,
  add column status text,
  add column company_id uuid,
  add column professional_id uuid,
  add column member_count integer,
  add column created_by_user_id uuid,
  add column created_by_role text;
alter table public.cohort_members
  add column individual_user_id text,
  add column added_at timestamptz;

alter table public.cohorts disable trigger set_updated_at;
alter table public.cohort_members disable trigger set_updated_at;
update public.cohorts set
  name = data->>'name',
  status = data->>'status',
  company_id = (data->>'companyId')::uuid,
  professional_id = (data->>'professionalId')::uuid,
  member_count = (data->>'memberCount')::integer,
  created_by_user_id = (data->>'createdByUserId')::uuid,
  created_by_role = data->>'createdByRole',
  data = data - array['name','status','companyId','professionalId','memberCount','createdByUserId','createdByRole'];
update public.cohort_members set
  individual_user_id = data->>'individualUserId',
  added_at = (data->>'addedAt')::timestamptz,
  data = data - array['individualUserId','addedAt'];
alter table public.cohorts enable trigger set_updated_at;
alter table public.cohort_members enable trigger set_updated_at;

create index cohorts_company_idx on public.cohorts (tenant_id, company_id);
create index cohort_members_individual_idx on public.cohort_members (tenant_id, individual_user_id);

create or replace function public.save_cohort_with_memberships(
  p_actor_id uuid, p_tenant_id text, p_cohort_id text,
  p_name text, p_professional_id uuid, p_member_ids text[], p_new_invitations jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor public.tenant_memberships;
  v_company public.tenant_memberships;
  v_professional public.tenant_memberships;
  v_member public.tenant_memberships;
  v_cohort public.cohorts;
  v_company_id uuid;
  v_id text;
  v_member_id text;
  v_invitation public.invitations;
  v_new jsonb;
  v_claimed uuid[] := '{}';
  v_invited text[] := '{}';
  v_cohort_member_id text;
  v_previous jsonb := '[]'::jsonb;
begin
  if nullif(btrim(p_tenant_id), '') is null or nullif(btrim(p_name), '') is null
     or coalesce(cardinality(p_member_ids), 0) < 2
     or array_position(p_member_ids, null) is not null
     or exists (select 1 from unnest(p_member_ids) id where nullif(btrim(id), '') is null)
     or cardinality(p_member_ids) <> (select count(distinct id) from unnest(p_member_ids) id) then
    raise exception 'Invalid cohort details' using errcode = '22023';
  end if;
  if jsonb_typeof(p_new_invitations) is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(p_new_invitations) i
                where jsonb_typeof(i) <> 'object' or nullif(i->>'id', '') is null
                  or not (i->>'id' = any(p_member_ids)))
     or jsonb_array_length(p_new_invitations) <>
        (select count(distinct i->>'id') from jsonb_array_elements(p_new_invitations) i) then
    raise exception 'Invalid invitations' using errcode = '22023';
  end if;

  select * into v_actor from public.tenant_memberships
  where user_id = p_actor_id and tenant_id = p_tenant_id and status = 'active'
  for update;
  if not found or v_actor.user_type not in ('company', 'professional') then
    raise exception 'Active manager membership required' using errcode = '42501';
  end if;
  if v_actor.user_type = 'company' then
    v_company_id := p_actor_id;
  else
    if p_professional_id is distinct from p_actor_id or v_actor.associated_company_id is null then
      raise exception 'Invalid professional scope' using errcode = '42501';
    end if;
    v_company_id := v_actor.associated_company_id;
  end if;

  select * into v_company from public.tenant_memberships
  where user_id = v_company_id and tenant_id = p_tenant_id
    and user_type = 'company' and status = 'active'
  for update;
  if not found then
    raise exception 'Active company membership required' using errcode = '42501';
  end if;
  if p_professional_id is not null then
    select * into v_professional from public.tenant_memberships
    where user_id = p_professional_id and tenant_id = p_tenant_id
      and user_type = 'professional' and status = 'active'
    for update;
    if not found or v_professional.associated_company_id is distinct from v_company_id then
      raise exception 'Invalid professional membership' using errcode = '42501';
    end if;
  end if;

  if p_cohort_id is not null then
    select * into v_cohort from public.cohorts where id = p_cohort_id for update;
    if not found or v_cohort.tenant_id <> p_tenant_id
       or v_cohort.company_id::text is distinct from v_company_id::text
       or (v_actor.user_type = 'professional'
           and v_cohort.professional_id::text is distinct from p_actor_id::text) then
      raise exception 'Cohort is outside manager scope' using errcode = '42501';
    end if;
    v_id := p_cohort_id;
    select coalesce(jsonb_agg(individual_user_id), '[]'::jsonb) into v_previous
    from public.cohort_members where cohort_id = v_id and individual_user_id is not null;
  else
    v_id := gen_random_uuid()::text;
  end if;

  for v_member_id in select id from unnest(p_member_ids) id order by id loop
    v_member := null;
    if v_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select * into v_member from public.tenant_memberships
      where user_id = v_member_id::uuid and tenant_id = p_tenant_id
      for update;
      if v_member.user_id is null and exists (select 1 from public.users where id = v_member_id::uuid) then
        raise exception 'User has no membership in this studio' using errcode = '42501';
      end if;
    end if;
    select i into v_new from jsonb_array_elements(p_new_invitations) i where i->>'id' = v_member_id;
    if v_member.user_id is not null then
      if v_new is not null or v_member.user_type <> 'individual' or v_member.status <> 'active'
         or (v_member.associated_company_id is not null and v_member.associated_company_id <> v_company_id)
         or (p_professional_id is not null and v_member.associated_professional_id is not null
             and v_member.associated_professional_id <> p_professional_id) then
        raise exception 'Member is not available in this scope' using errcode = '42501';
      end if;
      v_claimed := array_append(v_claimed, v_member.user_id);
    elsif v_new is not null then
      if nullif(btrim(v_new->>'firstName'), '') is null or nullif(btrim(v_new->>'lastName'), '') is null
         or lower(btrim(coalesce(v_new->>'email', ''))) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
         or nullif(btrim(v_new->>'phoneE164'), '') is null then
        raise exception 'Invalid invitation details' using errcode = '22023';
      end if;
      if exists (select 1 from public.invitations
                 where tenant_id = p_tenant_id and status = 'pending'
                   and email = lower(btrim(v_new->>'email'))::citext)
         or exists (select 1 from public.users u join public.tenant_memberships m on m.user_id = u.id
                    where u.email = lower(btrim(v_new->>'email'))::citext
                      and m.tenant_id = p_tenant_id) then
        raise exception 'Invitation or membership already exists' using errcode = '23505';
      end if;
      insert into public.invitations (
        id, tenant_id, email, phone_e164, first_name, last_name, full_name, user_type, status,
        associated_company_id, associated_professional_id, company_name, created_by_user_id, created_by_role
      ) values (
        v_member_id, p_tenant_id, lower(btrim(v_new->>'email')), btrim(v_new->>'phoneE164'),
        btrim(v_new->>'firstName'), btrim(v_new->>'lastName'),
        btrim(v_new->>'firstName') || ' ' || btrim(v_new->>'lastName'), 'individual', 'pending',
        v_company_id, p_professional_id, coalesce(v_company.company_name, ''), p_actor_id, v_actor.user_type
      );
      v_invited := array_append(v_invited, v_member_id);
    else
      select * into v_invitation from public.invitations
      where id = v_member_id and tenant_id = p_tenant_id and status = 'pending'
        and user_type = 'individual'
      for update;
      if not found
         or (v_invitation.associated_company_id is not null and v_invitation.associated_company_id <> v_company_id)
         or (v_invitation.associated_professional_id is not null
             and v_invitation.associated_professional_id is distinct from p_professional_id)
         or (v_invitation.associated_company_id is null and v_invitation.associated_professional_id is null
             and v_invitation.created_by_user_id is distinct from p_actor_id) then
        raise exception 'Invitation is not available in this scope' using errcode = '42501';
      end if;
      if exists (select 1 from public.users u join public.tenant_memberships m on m.user_id = u.id
                 where u.email = v_invitation.email and m.tenant_id = p_tenant_id) then
        raise exception 'Invitation or membership already exists' using errcode = '23505';
      end if;
      update public.invitations set associated_company_id = v_company_id,
        associated_professional_id = p_professional_id where id = v_member_id;
      v_invited := array_append(v_invited, v_member_id);
    end if;
  end loop;

  insert into public.cohorts (id, tenant_id, company_id, name, professional_id, status, member_count, created_by_user_id, created_by_role)
  values (v_id, p_tenant_id, v_company_id, btrim(p_name), p_professional_id,
    case when cardinality(p_member_ids) >= 2 then 'active' else 'inactive' end,
    cardinality(p_member_ids), p_actor_id, v_actor.user_type)
  on conflict (id) do update set name = excluded.name, professional_id = excluded.professional_id,
    status = excluded.status, member_count = excluded.member_count;
  delete from public.cohort_members where cohort_id = v_id;
  foreach v_member_id in array p_member_ids loop
    if v_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      if p_professional_id is not null and v_member_id::uuid = any(v_claimed) then
        update public.tenant_memberships set associated_company_id = v_company_id,
          associated_professional_id = p_professional_id
        where user_id = v_member_id::uuid and tenant_id = p_tenant_id;
      end if;
    end if;
    insert into public.cohort_members (cohort_id, tenant_id, company_id, professional_id, added_by_user_id, individual_user_id, added_at)
    values (v_id, p_tenant_id, v_company_id, p_professional_id, p_actor_id, v_member_id, now())
    returning id into v_cohort_member_id;
    if v_member_id = any(v_invited) then
      insert into public.cohort_invitation_links (cohort_member_id, invitation_id, tenant_id)
      values (v_cohort_member_id, v_member_id, p_tenant_id);
    end if;
  end loop;
  return jsonb_build_object('cohortId', v_id, 'previousMemberIds', v_previous);
end $$;


create or replace function app.link_claimed_cohort_invitation() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_row record;
  v_count integer;
begin
  if not exists (select 1 from public.cohort_invitation_links
                 where invitation_id = new.id and tenant_id = new.tenant_id) then
    return new;
  end if;
  if new.claimed_user_id is null or (auth.uid() is not null and auth.uid() <> new.claimed_user_id)
     or not exists (
       select 1 from public.users u join public.tenant_memberships m on m.user_id = u.id
       where u.id = new.claimed_user_id and u.email = new.email and u.user_type <> 'superadmin'
         and m.tenant_id = new.tenant_id and m.user_type = 'individual' and m.status = 'active'
         and m.associated_company_id is not distinct from new.associated_company_id
         and m.associated_professional_id is not distinct from new.associated_professional_id
     ) then
    raise exception 'Cohort invitation claim is invalid' using errcode = '42501';
  end if;
  for v_row in
    select cm.id, cm.cohort_id, cm.tenant_id, cm.company_id, cm.professional_id,
           cm.individual_user_id, c.tenant_id as cohort_tenant_id, c.company_id as cohort_company_id, c.professional_id as cohort_professional_id
    from public.cohort_invitation_links l
    join public.cohort_members cm on cm.id = l.cohort_member_id
    join public.cohorts c on c.id = cm.cohort_id
    where l.invitation_id = new.id and l.tenant_id = new.tenant_id
    order by c.id, cm.id for update of c, cm
  loop
    if v_row.tenant_id is distinct from new.tenant_id
       or v_row.cohort_tenant_id is distinct from new.tenant_id
       or v_row.company_id is distinct from new.associated_company_id
       or v_row.professional_id is distinct from new.associated_professional_id
       or v_row.individual_user_id is distinct from new.id
       or v_row.cohort_company_id::text is distinct from new.associated_company_id::text
       or v_row.cohort_professional_id::text is distinct from new.associated_professional_id::text then
      raise exception 'Cohort invitation scope changed' using errcode = '42501';
    end if;
    if exists (select 1 from public.cohort_members
               where cohort_id = v_row.cohort_id and id <> v_row.id
                 and individual_user_id = new.claimed_user_id::text) then
      delete from public.cohort_members where id = v_row.id;
      select count(*) into v_count from public.cohort_members where cohort_id = v_row.cohort_id;
      update public.cohorts set member_count = v_count,
        status = case when v_count >= 2 then 'active' else 'inactive' end
      where id = v_row.cohort_id;
    else
      update public.cohort_members set individual_user_id = new.claimed_user_id::text
      where id = v_row.id;
      delete from public.cohort_invitation_links where cohort_member_id = v_row.id;
    end if;
  end loop;
  return new;
end $$;
