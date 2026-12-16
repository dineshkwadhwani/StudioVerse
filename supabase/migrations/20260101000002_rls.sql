-- Row Level Security, translated from firestore.rules.
-- Parity rule: where Firestore allowed "any signed-in user", the policy is `to authenticated using (true)`.
-- Deliberate tightenings vs Firestore (documented in plan.md):
--   * wallets / wallet_transactions: NO client insert/update. Mutations go through SECURITY DEFINER RPCs (Phase 5).
--   * guest_logs: NO client insert (rules allowed it, but production writes are server-mediated with the service role).
--   * users: non-superadmins cannot change user_type, tenant_id, email or id (privilege-escalation guard).
--   * messages: sender_user_id must equal the caller on insert.
--   * isMasterSuperadminPhone bootstrap removed; the first superadmin is created by a service-role script.

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to anon, authenticated, service_role;

-- ── Helpers (SECURITY DEFINER so policies on public.users do not recurse) ───
create or replace function app.user_type() returns text
language sql stable security definer set search_path = public as
$$ select u.user_type from public.users u where u.id = auth.uid() $$;

create or replace function app.tenant_id() returns text
language sql stable security definer set search_path = public as
$$ select u.tenant_id from public.users u where u.id = auth.uid() $$;

create or replace function app.company_id() returns uuid
language sql stable security definer set search_path = public as
$$ select u.associated_company_id from public.users u where u.id = auth.uid() $$;

create or replace function app.is_superadmin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select u.user_type = 'superadmin' from public.users u where u.id = auth.uid()), false) $$;

create or replace function app.is_company() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(app.user_type() = 'company', false) $$;

create or replace function app.is_professional() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(app.user_type() = 'professional', false) $$;

create or replace function app.can_read_assignment_artifact(p_assignment_id text, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$
  select auth.uid() is not null and (
    p_user_id = auth.uid()
    or exists (
      select 1 from public.assignments a
      where a.id = p_assignment_id and (a.assigner_id = auth.uid() or a.assignee_id = auth.uid())
    )
  )
$$;

create or replace function app.can_access_plan_subject(p_subject uuid)
returns boolean language sql stable security definer set search_path = public as
$$
  select exists (
    select 1 from public.users s
    where s.id = p_subject
      and (s.associated_professional_id = auth.uid() or s.associated_company_id = auth.uid())
  )
$$;

grant execute on all functions in schema app to anon, authenticated, service_role;

-- ── Guards that RLS cannot express (old.* vs new.*) ─────────────────────────
create or replace function app.guard_user_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not app.is_superadmin() then
    if new.id is distinct from old.id
       or new.user_type is distinct from old.user_type
       or new.tenant_id is distinct from old.tenant_id
       or new.email is distinct from old.email
       or new.legacy_firebase_uid is distinct from old.legacy_firebase_uid then
      raise exception 'Not allowed to change protected user columns' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger guard_user_columns before update on public.users
  for each row execute function app.guard_user_columns();

create or replace function app.guard_plan_immutables() returns trigger
language plpgsql as $$
begin
  if new.tenant_id <> old.tenant_id
     or new.creator_user_id <> old.creator_user_id
     or new.subject_user_id <> old.subject_user_id then
    raise exception 'Development plan identity fields are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_plan_immutables before update on public.development_plans
  for each row execute function app.guard_plan_immutables();

create or replace function app.guard_coin_request_update() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not app.is_superadmin() then
    if new.requester_professional_id <> old.requester_professional_id
       or new.company_id is distinct from old.company_id
       or new.tenant_id <> old.tenant_id
       or new.amount <> old.amount then
      raise exception 'Coin request identity fields are immutable' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger guard_coin_request_update before update on public.coin_requests
  for each row execute function app.guard_coin_request_update();

-- ── Enable RLS everywhere (default deny) ────────────────────────────────────
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ── Users ───────────────────────────────────────────────────────────────────
create policy users_select on public.users for select to authenticated using (true);
create policy users_insert on public.users for insert to authenticated
  with check (
    app.is_superadmin()
    or (id = auth.uid() and user_type in ('company', 'professional', 'individual'))
  );
create policy users_update on public.users for update to authenticated
  using (
    app.is_superadmin()
    or id = auth.uid()
    or (app.is_company() and associated_company_id = auth.uid())
    or (app.is_company() and user_type in ('professional', 'individual')
        and tenant_id = app.tenant_id() and associated_company_id is null)
    or (app.is_professional() and associated_professional_id = auth.uid())
    or (app.is_professional() and user_type = 'individual'
        and tenant_id = app.tenant_id() and associated_professional_id is null)
  )
  with check (true);

-- ── Invitations ─────────────────────────────────────────────────────────────
create policy invitations_select on public.invitations for select to authenticated using (true);
create policy invitations_insert on public.invitations for insert to authenticated with check (true);
create policy invitations_update on public.invitations for update to authenticated using (true) with check (true);

-- ── Tenants (public read, superadmin write) ─────────────────────────────────
create policy tenants_select on public.tenants for select to anon, authenticated using (true);
create policy tenants_write on public.tenants for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

-- ── Wallets (read only; writes via RPC) ─────────────────────────────────────
create policy wallets_select on public.wallets for select to authenticated
  using (
    app.is_superadmin()
    or user_id = auth.uid()
    or (app.is_company() and exists (
          select 1 from public.users u where u.id = wallets.user_id and u.associated_company_id = auth.uid()))
  );
create policy wallet_tx_select on public.wallet_transactions for select to authenticated
  using (app.is_superadmin() or user_id = auth.uid());

-- ── Assessments ─────────────────────────────────────────────────────────────
-- PARITY: public read and any-signed-in write, as in Firestore. Harden in Phase 7.
create policy assessments_select on public.assessments for select to anon, authenticated using (true);
create policy assessments_write on public.assessments for all to authenticated using (true) with check (true);

create policy assessment_questions_select on public.assessment_questions for select to authenticated using (true);
create policy assessment_questions_write on public.assessment_questions for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

create policy attempts_select on public.assessment_attempts for select to authenticated
  using (app.is_superadmin() or user_id = auth.uid());
create policy attempts_insert on public.assessment_attempts for insert to authenticated with check (true);
create policy attempts_update on public.assessment_attempts for update to authenticated
  using (app.is_superadmin() or user_id = auth.uid()) with check (true);

create policy reports_select on public.assessment_reports for select to authenticated
  using (app.is_superadmin() or app.can_read_assignment_artifact(assignment_id, user_id));
create policy reports_insert on public.assessment_reports for insert to authenticated with check (true);
create policy reports_update on public.assessment_reports for update to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

-- ── Programs / Events (PARITY: public read, any-signed-in write) ────────────
create policy programs_select on public.programs for select to anon, authenticated using (true);
create policy programs_write on public.programs for all to authenticated using (true) with check (true);
create policy events_select on public.events for select to anon, authenticated using (true);
create policy events_write on public.events for all to authenticated using (true) with check (true);

-- ── Assignments ─────────────────────────────────────────────────────────────
create policy assignments_select on public.assignments for select to authenticated using (true);
create policy assignments_insert on public.assignments for insert to authenticated with check (true);
create policy assignments_update on public.assignments for update to authenticated
  using (app.is_superadmin() or assigner_id = auth.uid() or assignee_id = auth.uid())
  with check (true);

-- ── Development plans ───────────────────────────────────────────────────────
create policy plans_select on public.development_plans for select to authenticated
  using (
    app.is_superadmin()
    or auth.uid() = any (editor_user_ids)
    or creator_user_id = auth.uid()
    or subject_user_id = auth.uid()
    or app.can_access_plan_subject(subject_user_id)
  );
create policy plans_insert on public.development_plans for insert to authenticated
  with check (
    id = tenant_id || '__' || subject_user_id::text
    and (
      app.is_superadmin()
      or creator_user_id = auth.uid()
      or auth.uid() = any (editor_user_ids)
      or app.can_access_plan_subject(subject_user_id)
    )
  );
create policy plans_update on public.development_plans for update to authenticated
  using (
    app.is_superadmin()
    or creator_user_id = auth.uid()
    or auth.uid() = any (editor_user_ids)
    or app.can_access_plan_subject(subject_user_id)
  )
  with check (id = tenant_id || '__' || subject_user_id::text);
create policy plans_delete on public.development_plans for delete to authenticated using (app.is_superadmin());

-- ── Cohorts ─────────────────────────────────────────────────────────────────
create policy cohorts_select on public.cohorts for select to authenticated using (true);
create policy cohorts_insert on public.cohorts for insert to authenticated with check (true);
create policy cohorts_update on public.cohorts for update to authenticated using (true) with check (true);
create policy cohorts_delete on public.cohorts for delete to authenticated using (app.is_superadmin());

create policy cohort_members_select on public.cohort_members for select to authenticated using (true);
create policy cohort_members_insert on public.cohort_members for insert to authenticated with check (true);
create policy cohort_members_update on public.cohort_members for update to authenticated
  using (
    app.is_superadmin()
    or (app.is_company() and company_id = auth.uid())
    or (app.is_professional() and professional_id = auth.uid())
  ) with check (true);
create policy cohort_members_delete on public.cohort_members for delete to authenticated
  using (
    app.is_superadmin()
    or (app.is_company() and (company_id = auth.uid() or company_id is null))
    or (app.is_professional() and professional_id = auth.uid())
    or added_by_user_id = auth.uid()
  );

create policy cohort_assignments_select on public.cohort_assignments for select to authenticated using (true);
create policy cohort_assignments_insert on public.cohort_assignments for insert to authenticated with check (true);
create policy cohort_assignments_update on public.cohort_assignments for update to authenticated using (true) with check (true);
create policy cohort_assignments_delete on public.cohort_assignments for delete to authenticated using (app.is_superadmin());

-- ── Referrals ───────────────────────────────────────────────────────────────
create policy referrals_select on public.referrals for select to authenticated using (true);
create policy referrals_insert on public.referrals for insert to authenticated with check (true);
create policy referrals_update on public.referrals for update to authenticated using (true) with check (true);
create policy referrals_delete on public.referrals for delete to authenticated using (app.is_superadmin());

-- ── Coin requests ───────────────────────────────────────────────────────────
create policy coin_requests_insert on public.coin_requests for insert to authenticated
  with check (
    app.is_professional()
    and requester_professional_id = auth.uid()
    and tenant_id = app.tenant_id()
    and company_id is not distinct from app.company_id()
    and status = 'pending'
    and amount > 0
  );
create policy coin_requests_select on public.coin_requests for select to authenticated
  using (
    app.is_superadmin()
    or requester_professional_id = auth.uid()
    or company_id = auth.uid()
    or (app.is_company() and company_id = app.company_id())
  );
create policy coin_requests_update on public.coin_requests for update to authenticated
  using (
    app.is_superadmin()
    or (app.is_company() and (company_id = app.company_id() or company_id = auth.uid()) and status = 'pending')
  )
  with check (app.is_superadmin() or status in ('approved', 'denied'));

-- ── Coin orders ─────────────────────────────────────────────────────────────
create policy coin_orders_select on public.coin_orders for select to authenticated
  using (app.is_superadmin() or user_id = auth.uid() or created_by = auth.uid());
create policy coin_orders_insert on public.coin_orders for insert to authenticated with check (true);
create policy coin_orders_update on public.coin_orders for update to authenticated
  using (app.is_superadmin() or user_id = auth.uid()) with check (true);

-- ── Reference data ──────────────────────────────────────────────────────────
create policy coin_packages_select on public.coin_packages for select to anon, authenticated using (true);
create policy coin_packages_write on public.coin_packages for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

create policy bot_knowledge_select on public.bot_knowledge for select to anon, authenticated using (true);
create policy bot_knowledge_write on public.bot_knowledge for all to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

do $$
declare t text;
begin
  foreach t in array array['earning_packages', 'categories', 'languages', 'competency',
                           'promotion_packages', 'listing_packages', 'bot_hero_packages'] loop
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    execute format('create policy %I on public.%I for all to authenticated using (app.is_superadmin()) with check (app.is_superadmin())', t || '_write', t);
  end loop;
end $$;

-- ── Promotion / Bot Hero requests ───────────────────────────────────────────
create policy ppr_select on public.program_promotion_requests for select to authenticated using (true);
create policy ppr_insert on public.program_promotion_requests for insert to authenticated with check (true);
create policy ppr_update on public.program_promotion_requests for update to authenticated using (true) with check (true);
create policy ppr_delete on public.program_promotion_requests for delete to authenticated using (app.is_superadmin());

create policy bhr_select on public.bot_hero_requests for select to authenticated using (true);
create policy bhr_insert on public.bot_hero_requests for insert to authenticated with check (true);
create policy bhr_update on public.bot_hero_requests for update to authenticated using (true) with check (true);
create policy bhr_delete on public.bot_hero_requests for delete to authenticated using (app.is_superadmin());

-- ── Cashout ─────────────────────────────────────────────────────────────────
create policy cashout_select on public.cashout_requests for select to authenticated
  using (app.is_superadmin() or requester_user_id = auth.uid());
create policy cashout_insert on public.cashout_requests for insert to authenticated with check (true);
create policy cashout_update on public.cashout_requests for update to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

-- ── Logs ────────────────────────────────────────────────────────────────────
create policy notification_logs_select on public.notification_logs for select to authenticated using (app.is_superadmin());
create policy notification_logs_insert on public.notification_logs for insert to authenticated with check (true);
create policy audit_logs_select on public.audit_logs for select to authenticated using (app.is_superadmin());
create policy guest_logs_select on public.guest_logs for select to authenticated using (app.is_superadmin());
-- notification_dispatch_markers: no policies (service role only).

-- ── Leads and messages ──────────────────────────────────────────────────────
create policy lead_unlocks_select on public.lead_unlocks for select to authenticated using (true);
create policy lead_unlocks_insert on public.lead_unlocks for insert to authenticated with check (true);
create policy lead_unlocks_update on public.lead_unlocks for update to authenticated
  using (app.is_superadmin()) with check (app.is_superadmin());

create policy messages_select on public.messages for select to authenticated
  using (sender_user_id = auth.uid() or receiver_user_id = auth.uid());
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_user_id = auth.uid());
create policy messages_update on public.messages for update to authenticated
  using (receiver_user_id = auth.uid())
  with check (response_type in ('ignore', 'interested'));
