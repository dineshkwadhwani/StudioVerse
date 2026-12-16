-- Add tenant-scoped roles without changing the existing single-studio login flow.
-- Multi-studio registration must not be enabled until all authorization paths
-- use these memberships.
create table public.tenant_memberships (
  user_id uuid not null references public.users (id) on delete cascade,
  tenant_id text not null references public.tenants (id) on delete restrict,
  user_type text not null check (user_type in ('company', 'professional', 'individual')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  associated_company_id uuid references public.users (id) on delete set null,
  associated_professional_id uuid references public.users (id) on delete set null,
  company_name text,
  created_by_user_id uuid,
  created_by_role text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, tenant_id)
);

create index tenant_memberships_tenant_type_idx
  on public.tenant_memberships (tenant_id, user_type);

insert into public.tenant_memberships (
  user_id, tenant_id, user_type, status, associated_company_id,
  associated_professional_id, company_name, created_by_user_id, created_by_role,
  data, created_at, updated_at
)
select id, tenant_id, user_type, status, associated_company_id,
       associated_professional_id, company_name, created_by_user_id, created_by_role,
       case when data ? 'companyPosition'
            then jsonb_build_object('companyPosition', data->'companyPosition')
            else '{}'::jsonb end,
       created_at, updated_at
from public.users
where user_type in ('company', 'professional', 'individual');

create function app.create_initial_tenant_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_type in ('company', 'professional', 'individual') then
    insert into public.tenant_memberships (
      user_id, tenant_id, user_type, status, associated_company_id,
      associated_professional_id, company_name, created_by_user_id, created_by_role, data
    ) values (
      new.id, new.tenant_id, new.user_type, new.status, new.associated_company_id,
      new.associated_professional_id, new.company_name, new.created_by_user_id, new.created_by_role,
      jsonb_strip_nulls(jsonb_build_object(
        'companyPosition', new.data->'companyPosition',
        'invitationId', new.data->'invitationId'
      ))
    );
  end if;
  return new;
end $$;

create trigger create_initial_tenant_membership after insert on public.users
  for each row execute function app.create_initial_tenant_membership();

alter table public.tenant_memberships enable row level security;

create policy tenant_memberships_select on public.tenant_memberships
  for select to authenticated
  using (user_id = auth.uid() or app.is_superadmin());

create function app.has_active_tenant_membership(p_tenant_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tenant_memberships m
    where m.user_id = auth.uid() and m.tenant_id = p_tenant_id and m.status = 'active'
  )
$$;
revoke all on function app.has_active_tenant_membership(text) from public, anon;
grant execute on function app.has_active_tenant_membership(text) to authenticated, service_role;

-- These restrictions combine with the existing ownership policies. Membership
-- alone does not grant access to another person's wallet or assessment report.
create policy wallets_tenant_boundary on public.wallets as restrictive
  for all to authenticated
  using (app.is_superadmin() or app.has_active_tenant_membership(tenant_id))
  with check (app.is_superadmin() or app.has_active_tenant_membership(tenant_id));
create policy wallet_transactions_tenant_boundary on public.wallet_transactions as restrictive
  for all to authenticated
  using (app.is_superadmin() or app.has_active_tenant_membership(tenant_id))
  with check (
    app.is_superadmin() or (
      app.has_active_tenant_membership(tenant_id)
      and exists (
        select 1 from public.wallets w
        where w.id = wallet_transactions.wallet_id
          and w.tenant_id = wallet_transactions.tenant_id
          and w.user_id is not distinct from wallet_transactions.user_id
      )
    )
  );
create policy assessment_attempts_tenant_boundary on public.assessment_attempts as restrictive
  for all to authenticated
  using (app.is_superadmin() or app.has_active_tenant_membership(tenant_id))
  with check (
    app.is_superadmin() or (
      user_id = auth.uid()
      and app.has_active_tenant_membership(tenant_id)
      and exists (
        select 1 from public.assessments a
        where a.id = assessment_attempts.assessment_id
          and (a.tenant_id = assessment_attempts.tenant_id
               or assessment_attempts.tenant_id = any (a.tenant_ids))
      )
      and (assignment_id is null or exists (
        select 1 from public.assignments a
        where a.id = assessment_attempts.assignment_id
          and a.tenant_id = assessment_attempts.tenant_id
          and a.assignee_id = auth.uid()
      ))
    )
  );
create policy assessment_reports_tenant_boundary on public.assessment_reports as restrictive
  for all to authenticated
  using (app.is_superadmin() or app.has_active_tenant_membership(tenant_id))
  with check (
    app.is_superadmin() or (
      user_id = auth.uid()
      and app.has_active_tenant_membership(tenant_id)
      and (assessment_id is null or exists (
        select 1 from public.assessments a
        where a.id = assessment_reports.assessment_id
          and (a.tenant_id = assessment_reports.tenant_id
               or assessment_reports.tenant_id = any (a.tenant_ids))
      ))
      and (attempt_id is null or exists (
        select 1 from public.assessment_attempts a
        where a.id = assessment_reports.attempt_id
          and a.tenant_id = assessment_reports.tenant_id
          and a.user_id = auth.uid()
      ))
      and (assignment_id is null or exists (
        select 1 from public.assignments a
        where a.id = assessment_reports.assignment_id
          and a.tenant_id = assessment_reports.tenant_id
          and a.assignee_id = auth.uid()
      ))
    )
  );

revoke all on public.tenant_memberships from anon, authenticated;
grant select on public.tenant_memberships to authenticated;
grant select, insert, update, delete on public.tenant_memberships to service_role;

create trigger set_updated_at before update on public.tenant_memberships
  for each row execute function public.set_updated_at();

-- Service-only: registration either creates the shared profile and its first
-- membership together, or adds a membership without overwriting the profile.
create function public.register_tenant_membership(
  p_user_id uuid, p_tenant_id text, p_email text, p_user_type text,
  p_full_name text, p_phone text, p_company_name text, p_position text
) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_user public.users;
  v_created integer;
begin
  if p_user_type not in ('company', 'professional', 'individual')
     or nullif(btrim(p_full_name), '') is null
     or (p_user_type = 'company' and nullif(btrim(p_company_name), '') is null) then
    raise exception 'Invalid registration details' using errcode = '22023';
  end if;

  if not exists (
    select 1 from auth.users
    where id = p_user_id and lower(email) = lower(p_email)
  ) then
    raise exception 'Authenticated identity does not match email' using errcode = '42501';
  end if;

  insert into public.users (
    id, tenant_id, email, phone_e164, full_name, user_type, status,
    company_name, assignment_eligible, last_login_at, data
  ) values (
    p_user_id, p_tenant_id, lower(p_email), p_phone, btrim(p_full_name),
    p_user_type, 'active', nullif(btrim(p_company_name), ''), true, now(),
    case when nullif(btrim(p_position), '') is null then '{}'::jsonb
         else jsonb_build_object('companyPosition', btrim(p_position)) end
  ) on conflict (id) do nothing;
  get diagnostics v_created = row_count;

  select * into strict v_user from public.users where id = p_user_id for update;
  if lower(v_user.email::text) <> lower(p_email) then
    raise exception 'Profile email does not match authenticated identity' using errcode = '42501';
  end if;
  if v_user.user_type = 'superadmin' then
    raise exception 'Superadmins cannot register as studio users' using errcode = '42501';
  end if;

  if v_created = 0 then
    insert into public.tenant_memberships (user_id, tenant_id, user_type, company_name, data)
    values (
      p_user_id, p_tenant_id, p_user_type, nullif(btrim(p_company_name), ''),
      case when nullif(btrim(p_position), '') is null then '{}'::jsonb
           else jsonb_build_object('companyPosition', btrim(p_position)) end
    );
  end if;

  return to_jsonb(v_user) || jsonb_build_object('tenant_id', p_tenant_id, 'user_type', p_user_type);
end $$;

revoke all on function public.register_tenant_membership(uuid, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.register_tenant_membership(uuid, text, text, text, text, text, text, text)
  to service_role;

-- A verified identity can claim an invitation in another studio without
-- changing its shared profile or its existing studio memberships.
create function public.claim_tenant_invitation(p_user_id uuid, p_email text, p_tenant_id text)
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
      company_name, created_by_user_id, created_by_role, data
    ) values (
      p_user_id, v_inv.tenant_id, v_inv.user_type, v_inv.associated_company_id,
      v_inv.associated_professional_id, v_inv.company_name, v_inv.created_by_user_id,
      v_inv.created_by_role, jsonb_build_object('invitationId', v_inv.id)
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

revoke all on function public.claim_tenant_invitation(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_tenant_invitation(uuid, text, text) to service_role;
