-- Membership is evaluated for the row's tenant, never from the shared user profile.
create or replace function app.is_superadmin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select u.user_type = 'superadmin' and u.status = 'active'
    from public.users u where u.id = auth.uid()), false)
$$;

create function app.selected_tenant(p_tenant text) returns boolean
language plpgsql stable set search_path = public, pg_temp as $$
declare
  headers jsonb;
begin
  headers := nullif(current_setting('request.headers', true), '')::jsonb;
  return coalesce(headers->>'x-studio-id' = p_tenant, false);
exception when invalid_text_representation then
  return false;
end $$;
create function app.tenant_role(p_tenant text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_type from public.tenant_memberships m
  where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
    and app.selected_tenant(p_tenant)
$$;
create function app.tenant_member(p_tenant text, p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant and m.user_id = p_user and m.status = 'active')
    and (app.is_superadmin() or (app.selected_tenant(p_tenant) and app.has_active_tenant_membership(p_tenant)))
$$;
create function app.tenant_company_of(p_tenant text, p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.tenant_role(p_tenant) = 'company' and exists (
    select 1 from public.tenant_memberships m where m.tenant_id = p_tenant
      and m.user_id = p_user and m.status = 'active' and m.associated_company_id = auth.uid())
$$;
revoke all on function app.tenant_role(text), app.tenant_member(text, uuid), app.tenant_company_of(text, uuid), app.selected_tenant(text) from public, anon;
grant execute on function app.tenant_role(text), app.tenant_member(text, uuid), app.tenant_company_of(text, uuid), app.selected_tenant(text) to authenticated, service_role;

drop policy tenant_memberships_select on public.tenant_memberships;
create policy tenant_memberships_select on public.tenant_memberships for select to authenticated
  using (app.is_superadmin() or user_id = auth.uid()
    or (status = 'active' and app.selected_tenant(tenant_id) and app.has_active_tenant_membership(tenant_id)));

-- A header selects context; the policies below still independently require
-- active membership and ownership. Own memberships remain readable to bootstrap.
do $$
declare t text;
begin
  foreach t in array array['wallets', 'wallet_transactions', 'assessment_attempts',
    'assessment_reports', 'assignments', 'invitations', 'coin_orders', 'coin_requests',
    'cashout_requests'] loop
    execute format(
      'create policy selected_studio_boundary on public.%I as restrictive for all to authenticated using (app.is_superadmin() or app.selected_tenant(tenant_id)) with check (app.is_superadmin() or app.selected_tenant(tenant_id))', t
    );
  end loop;
end $$;

-- Initial memberships must only be provisioned by trusted registration.
drop policy users_select on public.users;
drop policy users_update on public.users;
drop policy users_insert on public.users;
create policy users_select on public.users for select to authenticated using (
  id = auth.uid() or app.is_superadmin() or exists (
    select 1 from public.tenant_memberships m
    where m.user_id = users.id and m.status = 'active'
      and app.selected_tenant(m.tenant_id) and app.has_active_tenant_membership(m.tenant_id)));
create policy users_update on public.users for update to authenticated
  using (id = auth.uid() or app.is_superadmin())
  with check (id = auth.uid() or app.is_superadmin());
create policy users_insert on public.users for insert to authenticated
  with check (app.is_superadmin());

create function app.guard_superadmin_status() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' and old.user_type = 'superadmin'
     and new.status is distinct from old.status and not app.is_superadmin() then
    raise exception 'Superadmin status requires an active superadmin' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_superadmin_status before update on public.users
  for each row execute function app.guard_superadmin_status();

create function app.guard_user_self_privileges() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' and old.id = auth.uid() and not app.is_superadmin()
     and (new.status is distinct from old.status
       or new.associated_company_id is distinct from old.associated_company_id
       or new.associated_professional_id is distinct from old.associated_professional_id) then
    raise exception 'User status and associations require a trusted update' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_user_self_privileges before update on public.users
  for each row execute function app.guard_user_self_privileges();

-- Balances and ledger entries are trusted-server-only, including for superadmins.
drop policy wallets_select on public.wallets;
drop policy wallets_insert on public.wallets;
drop policy wallets_update on public.wallets;
create policy wallets_select on public.wallets for select to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id)
    and (user_id = auth.uid() or app.tenant_company_of(tenant_id, user_id))));
drop policy wallet_tx_select on public.wallet_transactions;
drop policy wallet_tx_insert on public.wallet_transactions;
drop policy wallet_tx_update on public.wallet_transactions;
create policy wallet_tx_select on public.wallet_transactions for select to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id)
    and (user_id = auth.uid() or app.tenant_company_of(tenant_id, user_id))));

-- Orders are created and completed only by the trusted payment backend.
drop policy coin_orders_insert on public.coin_orders;
drop policy coin_orders_update on public.coin_orders;
create policy coin_orders_tenant_boundary on public.coin_orders as restrictive
  for select to authenticated using (app.is_superadmin() or app.has_active_tenant_membership(tenant_id));

drop policy coin_requests_select on public.coin_requests;
drop policy coin_requests_insert on public.coin_requests;
drop policy coin_requests_update on public.coin_requests;
create policy coin_requests_select on public.coin_requests for select to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id) and (
    requester_professional_id = auth.uid()
    or (company_id = auth.uid() and app.tenant_company_of(tenant_id, requester_professional_id)))));

drop policy cashout_select on public.cashout_requests;
drop policy cashout_insert on public.cashout_requests;
drop policy cashout_update on public.cashout_requests;
create policy cashout_select on public.cashout_requests for select to authenticated using (
  app.is_superadmin() or (requester_user_id = auth.uid() and app.has_active_tenant_membership(tenant_id)));

-- Catalog writes carry ownership, pricing and promotion decisions. They must use
-- trusted content/financial handlers; the existing public SELECTs are retained.
drop policy programs_write on public.programs;
drop policy events_write on public.events;
drop policy assessments_write on public.assessments;

drop policy bhr_select on public.bot_hero_requests;
drop policy bhr_insert on public.bot_hero_requests;
drop policy bhr_update on public.bot_hero_requests;
drop policy bhr_delete on public.bot_hero_requests;
create policy bhr_select on public.bot_hero_requests for select to authenticated using (
  app.is_superadmin() or (app.selected_tenant(tenant_id) and app.has_active_tenant_membership(tenant_id)
    and (professional_id = auth.uid() or status in ('approved', 'active'))));

drop policy ppr_select on public.program_promotion_requests;
drop policy ppr_insert on public.program_promotion_requests;
drop policy ppr_update on public.program_promotion_requests;
drop policy ppr_delete on public.program_promotion_requests;
create policy ppr_select on public.program_promotion_requests for select to authenticated using (
  app.is_superadmin() or (app.selected_tenant(tenant_id) and app.has_active_tenant_membership(tenant_id)));

-- Cohort membership and assignment relationships are provisioned by trusted RPCs.
drop policy cohorts_select on public.cohorts;
drop policy cohorts_insert on public.cohorts;
drop policy cohorts_update on public.cohorts;
drop policy cohorts_delete on public.cohorts;
create policy cohorts_select on public.cohorts for select to authenticated using (
  app.is_superadmin() or (app.selected_tenant(tenant_id) and app.has_active_tenant_membership(tenant_id)));

drop policy cohort_members_select on public.cohort_members;
drop policy cohort_members_insert on public.cohort_members;
drop policy cohort_members_update on public.cohort_members;
drop policy cohort_members_delete on public.cohort_members;
create policy cohort_members_select on public.cohort_members for select to authenticated using (
  app.is_superadmin() or exists (select 1 from public.cohorts c
    where c.id = cohort_members.cohort_id
      and (cohort_members.tenant_id is null or cohort_members.tenant_id = c.tenant_id)
      and app.selected_tenant(c.tenant_id) and app.has_active_tenant_membership(c.tenant_id)));

drop policy cohort_assignments_select on public.cohort_assignments;
drop policy cohort_assignments_insert on public.cohort_assignments;
drop policy cohort_assignments_update on public.cohort_assignments;
drop policy cohort_assignments_delete on public.cohort_assignments;
create policy cohort_assignments_select on public.cohort_assignments for select to authenticated using (
  app.is_superadmin() or exists (select 1 from public.cohorts c
    where c.id = cohort_assignments.cohort_id
      and (cohort_assignments.tenant_id is null or cohort_assignments.tenant_id = c.tenant_id)
      and app.selected_tenant(c.tenant_id) and app.has_active_tenant_membership(c.tenant_id)));

drop policy plans_select on public.development_plans;
drop policy plans_insert on public.development_plans;
drop policy plans_update on public.development_plans;
drop policy plans_delete on public.development_plans;
create policy plans_select on public.development_plans for select to authenticated using (
  app.is_superadmin() or (app.selected_tenant(tenant_id) and app.has_active_tenant_membership(tenant_id) and (
    subject_user_id = auth.uid() or creator_user_id = auth.uid() or auth.uid() = any(editor_user_ids)
    or app.tenant_company_of(tenant_id, subject_user_id)
    or (app.tenant_role(tenant_id) = 'professional' and exists (
      select 1 from public.tenant_memberships m where m.user_id = development_plans.subject_user_id
        and m.tenant_id = development_plans.tenant_id and m.status = 'active'
        and m.associated_professional_id = auth.uid())))));

-- Assignment participants and the company of either participant may read;
-- only the assigner or assignee can update, and identities cannot be rewritten.
drop policy assignments_select on public.assignments;
drop policy assignments_insert on public.assignments;
drop policy assignments_update on public.assignments;
create policy assignments_select on public.assignments for select to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id) and (
    assigner_id = auth.uid() or assignee_id = auth.uid()
    or app.tenant_company_of(tenant_id, assigner_id) or app.tenant_company_of(tenant_id, assignee_id))));
create policy assignments_update on public.assignments for update to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id) and (assigner_id = auth.uid() or assignee_id = auth.uid())))
  with check (app.is_superadmin() or (app.has_active_tenant_membership(tenant_id) and (assigner_id = auth.uid() or assignee_id = auth.uid())));

-- Client-created invitations cannot grant a company role, claim themselves, or
-- assert another company's/professional's relationship.
lock table public.invitations in share row exclusive mode;
do $$
begin
  if exists (select 1 from public.invitations where status = 'pending'
    group by tenant_id, lower(email::text) having count(*) > 1) then
    raise exception 'Duplicate pending invitations must be resolved before this migration';
  end if;
end $$;
create unique index invitations_one_pending_email_per_tenant_idx
  on public.invitations (tenant_id, lower(email::text)) where status = 'pending';

drop policy invitations_select on public.invitations;
drop policy invitations_insert on public.invitations;
drop policy invitations_update on public.invitations;
create policy invitations_select on public.invitations for select to authenticated using (
  app.is_superadmin() or (app.tenant_role(tenant_id) in ('company', 'professional') and created_by_user_id = auth.uid()));
create policy invitations_insert on public.invitations for insert to authenticated with check (
  app.is_superadmin() or (created_by_user_id = auth.uid() and status = 'pending'
    and claimed_user_id is null and claimed_at is null and (
      (app.tenant_role(tenant_id) = 'company' and user_type in ('professional', 'individual')
        and (associated_company_id is null or associated_company_id = auth.uid())
        and associated_professional_id is null and created_by_role = 'company')
      or (app.tenant_role(tenant_id) = 'professional' and user_type = 'individual'
        and (associated_professional_id is null or associated_professional_id = auth.uid())
        and (associated_company_id is null or exists (select 1 from public.tenant_memberships m
          where m.user_id = auth.uid() and m.tenant_id = invitations.tenant_id
            and m.status = 'active' and m.associated_company_id = invitations.associated_company_id
            and exists (select 1 from public.tenant_memberships company
              where company.tenant_id = invitations.tenant_id and company.user_id = invitations.associated_company_id
                and company.status = 'active' and company.user_type = 'company')))
        and created_by_role = 'professional'))));
create policy invitations_update on public.invitations for update to authenticated using (
  app.is_superadmin() or (created_by_user_id = auth.uid() and app.tenant_role(tenant_id) in ('company', 'professional')))
  with check (app.is_superadmin() or (created_by_user_id = auth.uid() and app.tenant_role(tenant_id) in ('company', 'professional')));

-- An assignment/attempt/report relationship must describe the same assessment
-- and subject. Tenant-boundary policies from migration 09 remain in force.
drop policy attempts_insert on public.assessment_attempts;
drop policy attempts_update on public.assessment_attempts;
create policy attempts_insert on public.assessment_attempts for insert to authenticated with check (
  app.is_superadmin() or (user_id = auth.uid() and app.has_active_tenant_membership(tenant_id)
    and (assignment_id is null or exists (select 1 from public.assignments a
      where a.id = assignment_id and a.tenant_id = assessment_attempts.tenant_id
        and a.assignee_id = auth.uid() and a.activity_type = 'assessment' and a.activity_id = assessment_id))));
create policy attempts_update on public.assessment_attempts for update to authenticated using (
  app.is_superadmin() or (user_id = auth.uid() and app.has_active_tenant_membership(tenant_id)))
  with check (app.is_superadmin() or (user_id = auth.uid() and app.has_active_tenant_membership(tenant_id)));
drop policy reports_insert on public.assessment_reports;
drop policy reports_select on public.assessment_reports;
create policy reports_select on public.assessment_reports for select to authenticated using (
  app.is_superadmin() or (app.has_active_tenant_membership(tenant_id) and (
    user_id = auth.uid() or exists (select 1 from public.assignments a
      where a.id = assessment_reports.assignment_id and a.tenant_id = assessment_reports.tenant_id
        and a.assignee_id = assessment_reports.user_id and a.assigner_id = auth.uid()))));
create policy reports_insert on public.assessment_reports for insert to authenticated with check (
  app.is_superadmin() or (user_id = auth.uid() and app.has_active_tenant_membership(tenant_id)
    and (attempt_id is null or exists (select 1 from public.assessment_attempts a
      where a.id = assessment_reports.attempt_id and a.tenant_id = assessment_reports.tenant_id
        and a.user_id = auth.uid() and a.assessment_id = assessment_reports.assessment_id
        and a.assignment_id is not distinct from assessment_reports.assignment_id))
    and (assignment_id is null or exists (select 1 from public.assignments a
      where a.id = assessment_reports.assignment_id and a.tenant_id = assessment_reports.tenant_id
        and a.assignee_id = auth.uid() and a.activity_type = 'assessment'
        and a.activity_id = assessment_reports.assessment_id))));

create function app.guard_tenant_owned_identity() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' and not app.is_superadmin() then
    if tg_table_name = 'wallets' then
      if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id or new.user_id is distinct from old.user_id then
        raise exception 'Tenant-owned identity fields are immutable' using errcode = '42501';
      end if;
    elsif tg_table_name = 'assessment_attempts' then
      if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id or new.user_id is distinct from old.user_id or new.assessment_id is distinct from old.assessment_id or new.assignment_id is distinct from old.assignment_id then
        raise exception 'Tenant-owned identity fields are immutable' using errcode = '42501';
      end if;
    elsif tg_table_name = 'assignments' then
      if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id or new.assigner_id is distinct from old.assigner_id or new.assignee_id is distinct from old.assignee_id or new.assignee_email is distinct from old.assignee_email or new.activity_type is distinct from old.activity_type or new.activity_id is distinct from old.activity_id or new.credits_required is distinct from old.credits_required or new.coins_deducted is distinct from old.coins_deducted or new.data->'cost' is distinct from old.data->'cost' or new.data->'cohortId' is distinct from old.data->'cohortId' or new.data->'cohortAssignmentId' is distinct from old.data->'cohortAssignmentId'
        or (old.status = 'recommended' and new.status is distinct from old.status)
        or (old.coins_deducted < old.credits_required and new.status is distinct from old.status
          and new.status in ('assigned', 'registered', 'in_progress', 'completed')) then
        raise exception 'Tenant-owned identity fields are immutable' using errcode = '42501';
      end if;
    elsif tg_table_name = 'invitations' then
      if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id or new.email is distinct from old.email or new.user_type is distinct from old.user_type or new.created_by_user_id is distinct from old.created_by_user_id or new.created_by_role is distinct from old.created_by_role or new.associated_company_id is distinct from old.associated_company_id or new.associated_professional_id is distinct from old.associated_professional_id or new.status is distinct from old.status or new.claimed_user_id is distinct from old.claimed_user_id or new.claimed_at is distinct from old.claimed_at then
        raise exception 'Tenant-owned identity fields are immutable' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger guard_tenant_owned_identity before update on public.wallets for each row execute function app.guard_tenant_owned_identity();
create trigger guard_tenant_owned_identity before update on public.assessment_attempts for each row execute function app.guard_tenant_owned_identity();
create trigger guard_tenant_owned_identity before update on public.assignments for each row execute function app.guard_tenant_owned_identity();
create trigger guard_tenant_owned_identity before update on public.invitations for each row execute function app.guard_tenant_owned_identity();
