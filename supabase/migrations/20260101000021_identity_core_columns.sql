lock table public.tenant_memberships in access exclusive mode;

do $$
begin
  if (select tgenabled from pg_trigger where tgrelid = 'public.tenant_memberships'::regclass
      and tgname = 'set_updated_at' and not tgisinternal) is distinct from 'O' then
    raise exception 'Unexpected set_updated_at trigger state on tenant_memberships';
  end if;
  if exists (
    select 1
    from public.tenant_memberships
    where data ? 'invitationId'
      and (
        jsonb_typeof(data) is distinct from 'object'
        or jsonb_typeof(data->'invitationId') not in ('string', 'null')
      )
  ) or exists (
    select 1
    from public.tenant_memberships
    where data ? 'invitationId'
      and jsonb_typeof(data->'invitationId') = 'string'
      and nullif(btrim(data->>'invitationId'), '') is null
  ) then
    raise exception 'Unexpected tenant membership invitationId JSON value';
  end if;
end $$;

alter table public.tenant_memberships
  add column invitation_id text;

alter table public.tenant_memberships disable trigger set_updated_at;
update public.tenant_memberships
set invitation_id = case
      when jsonb_typeof(data->'invitationId') = 'string' then data->>'invitationId'
      else null
    end,
    data = data - 'invitationId'
where data ? 'invitationId';
alter table public.tenant_memberships enable trigger set_updated_at;

create or replace function app.create_initial_tenant_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_type in ('company', 'professional', 'individual') then
    if new.data ? 'invitationId'
       and (jsonb_typeof(new.data) is distinct from 'object'
         or jsonb_typeof(new.data->'invitationId') not in ('string', 'null')
         or (jsonb_typeof(new.data->'invitationId') = 'string'
           and nullif(btrim(new.data->>'invitationId'), '') is null)) then
      raise exception 'Unexpected tenant membership invitationId JSON value' using errcode = '22023';
    end if;
    insert into public.tenant_memberships (
      user_id, tenant_id, user_type, status, associated_company_id,
      associated_professional_id, company_name, created_by_user_id, created_by_role,
      data, invitation_id
    ) values (
      new.id, new.tenant_id, new.user_type, new.status, new.associated_company_id,
      new.associated_professional_id, new.company_name, new.created_by_user_id, new.created_by_role,
      jsonb_strip_nulls(jsonb_build_object('companyPosition', new.data->'companyPosition')),
      new.data->>'invitationId'
    );
  end if;
  return new;
end $$;

-- A verified identity can claim an invitation in another studio without
-- changing its shared profile or its existing studio memberships.
create or replace function public.claim_tenant_invitation(p_user_id uuid, p_email text, p_tenant_id text)
returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_inv public.invitations;
  v_user public.users;
  v_created integer;
begin
  if not exists (
    select 1 from auth.users
    where id = p_user_id and lower(email) = lower(p_email)
  ) then
    raise exception 'Authenticated identity does not match email' using errcode = '42501';
  end if;

  select * into v_inv from public.invitations
  where tenant_id = p_tenant_id and email = p_email::citext and status = 'pending'
  order by created_at desc, id desc
  limit 1 for update;
  if not found then
    return null;
  end if;
  if v_inv.user_type not in ('company', 'professional', 'individual') then
    raise exception 'Invalid studio invitation role' using errcode = '22023';
  end if;
  if (v_inv.user_type = 'company' and
      (v_inv.associated_company_id is not null or v_inv.associated_professional_id is not null))
     or (v_inv.user_type = 'professional' and v_inv.associated_professional_id is not null) then
    raise exception 'Invalid invitation associations' using errcode = '22023';
  end if;
  if v_inv.associated_company_id is not null and not exists (
    select 1 from public.tenant_memberships m
    where m.user_id = v_inv.associated_company_id and m.tenant_id = p_tenant_id
      and m.user_type = 'company' and m.status = 'active'
  ) then
    raise exception 'Invited company association is not active in this studio' using errcode = '22023';
  end if;
  if v_inv.associated_professional_id is not null and not exists (
    select 1 from public.tenant_memberships m
    where m.user_id = v_inv.associated_professional_id and m.tenant_id = p_tenant_id
      and m.user_type = 'professional' and m.status = 'active'
      and (v_inv.associated_company_id is null or m.associated_company_id is null
           or m.associated_company_id = v_inv.associated_company_id)
  ) then
    raise exception 'Invited professional association is not active in this studio' using errcode = '22023';
  end if;

  insert into public.users (
    id, tenant_id, email, phone_e164, full_name, first_name, last_name, user_type, status,
    associated_company_id, associated_professional_id, company_name,
    created_by_user_id, created_by_role, assignment_eligible, last_login_at, data
  ) values (
    p_user_id, v_inv.tenant_id, v_inv.email, v_inv.phone_e164, coalesce(v_inv.full_name, ''),
    v_inv.first_name, v_inv.last_name, v_inv.user_type, 'active',
    v_inv.associated_company_id, v_inv.associated_professional_id, v_inv.company_name,
    v_inv.created_by_user_id, v_inv.created_by_role, true, now(),
    jsonb_build_object('invitationId', v_inv.id)
  ) on conflict (id) do nothing;
  get diagnostics v_created = row_count;

  select * into strict v_user from public.users where id = p_user_id for update;
  if lower(v_user.email::text) <> lower(p_email) or v_user.user_type = 'superadmin' then
    raise exception 'Identity cannot claim this invitation' using errcode = '42501';
  end if;

  if v_created = 0 then
    insert into public.tenant_memberships (
      user_id, tenant_id, user_type, associated_company_id, associated_professional_id,
      company_name, created_by_user_id, created_by_role, invitation_id
    ) values (
      p_user_id, v_inv.tenant_id, v_inv.user_type, v_inv.associated_company_id,
      v_inv.associated_professional_id, v_inv.company_name, v_inv.created_by_user_id,
      v_inv.created_by_role, v_inv.id
    ) on conflict (user_id, tenant_id) do nothing;
    if not found then
      return null;
    end if;
  end if;

  update public.invitations
  set status = 'claimed', claimed_user_id = p_user_id, claimed_at = now()
  where id = v_inv.id;

  update public.assignments
  set assignee_id = p_user_id
  where tenant_id = v_inv.tenant_id and assignee_id is null and assignee_email = v_inv.email;

  return to_jsonb(v_user) || jsonb_build_object(
    'tenant_id', v_inv.tenant_id, 'user_type', v_inv.user_type
  );
end $$;
