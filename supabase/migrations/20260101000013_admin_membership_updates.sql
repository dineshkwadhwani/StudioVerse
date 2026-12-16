-- Service-only: the selected membership and shared profile are changed in one transaction.
create function public.admin_update_user_membership(
  p_actor_id uuid, p_user_id uuid, p_tenant_id text, p_user_type text, p_status text,
  p_full_name text, p_phone text, p_company_name text,
  p_company_id uuid, p_professional_id uuid,
  p_expected_user_updated_at timestamptz, p_expected_membership_updated_at timestamptz
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor public.users;
  v_user public.users;
  v_member public.tenant_memberships;
  v_professional public.tenant_memberships;
begin
  select * into v_actor from public.users where id = p_actor_id for share;
  if not found or v_actor.user_type <> 'superadmin' or v_actor.status <> 'active' then
    raise exception 'Active superadmin required' using errcode = '42501';
  end if;
  if p_status not in ('active', 'inactive') or (p_full_name is not null and nullif(btrim(p_full_name), '') is null)
     or p_expected_user_updated_at is null then
    raise exception 'Invalid user details' using errcode = '22023';
  end if;
  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if v_user.updated_at is distinct from p_expected_user_updated_at then
    raise exception 'User changed since it was loaded' using errcode = '40001';
  end if;

  if v_user.user_type = 'superadmin' then
    if p_tenant_id <> 'platform' or p_user_type <> 'superadmin'
       or p_company_id is not null or p_professional_id is not null then
      raise exception 'Cannot change superadmin role or studio' using errcode = '42501';
    end if;
    if p_actor_id = p_user_id and p_status <> 'active' then
      raise exception 'Cannot deactivate your own account' using errcode = '42501';
    end if;
    update public.users set full_name = coalesce(btrim(p_full_name), v_user.full_name),
      phone_e164 = case when p_phone is null then v_user.phone_e164 else nullif(btrim(p_phone), '') end,
      status = p_status
      where id = p_user_id;
    return;
  end if;

  if p_tenant_id = 'platform' or p_user_type not in ('company', 'professional', 'individual')
     or p_expected_membership_updated_at is null then
    raise exception 'Invalid studio membership' using errcode = '22023';
  end if;
  select * into v_member from public.tenant_memberships
    where user_id = p_user_id and tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'Studio membership not found' using errcode = 'P0002';
  end if;
  if v_member.updated_at is distinct from p_expected_membership_updated_at then
    raise exception 'Membership changed since it was loaded' using errcode = '40001';
  end if;
  if (p_user_type = 'company' and (p_company_id is not null or p_professional_id is not null
       or nullif(btrim(p_company_name), '') is null))
     or (p_user_type = 'professional' and p_professional_id is not null)
     or p_user_id = p_company_id or p_user_id = p_professional_id then
    raise exception 'Invalid studio associations' using errcode = '22023';
  end if;
  if p_company_id is not null then
    perform 1 from public.tenant_memberships
      where user_id = p_company_id and tenant_id = p_tenant_id and user_type = 'company' and status = 'active'
      for share;
    if not found then raise exception 'Company is not active in this studio' using errcode = '22023'; end if;
  end if;
  if p_professional_id is not null then
    select * into v_professional from public.tenant_memberships
      where user_id = p_professional_id and tenant_id = p_tenant_id and user_type = 'professional' and status = 'active'
      for share;
    if not found or (p_company_id is not null and v_professional.associated_company_id is not null
       and v_professional.associated_company_id <> p_company_id) then
      raise exception 'Professional is not compatible with this studio' using errcode = '22023';
    end if;
  end if;
  if (p_user_type <> v_member.user_type or p_status <> 'active') and exists (
    select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant_id and m.user_id <> p_user_id
      and ((m.associated_company_id = p_user_id and (p_user_type <> 'company' or p_status <> 'active'))
        or (m.associated_professional_id = p_user_id and (p_user_type <> 'professional' or p_status <> 'active')))
  ) then
    raise exception 'Remove dependent studio associations first' using errcode = '23503';
  end if;
  if p_user_type = 'professional' and p_company_id is not null and exists (
    select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant_id and m.associated_professional_id = p_user_id
      and m.associated_company_id is not null and m.associated_company_id <> p_company_id
  ) then
    raise exception 'Professional has members in another company' using errcode = '23503';
  end if;
  if p_full_name is not null or p_phone is not null then
    update public.users set full_name = coalesce(btrim(p_full_name), v_user.full_name),
      phone_e164 = case when p_phone is null then v_user.phone_e164 else nullif(btrim(p_phone), '') end
      where id = p_user_id;
  end if;
  update public.tenant_memberships
    set user_type = p_user_type, status = p_status, company_name = nullif(btrim(p_company_name), ''),
        associated_company_id = p_company_id, associated_professional_id = p_professional_id
    where user_id = p_user_id and tenant_id = p_tenant_id;
end $$;

revoke all on function public.admin_update_user_membership(uuid,uuid,text,text,text,text,text,text,uuid,uuid,timestamptz,timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_update_user_membership(uuid,uuid,text,text,text,text,text,text,uuid,uuid,timestamptz,timestamptz)
  to service_role;
