-- StudioVerse core schema (Firestore -> Postgres).
-- Convention: typed columns for ids, relations, status and queried fields; `data jsonb` for the long tail
-- of rarely-queried profile/content fields so the TypeScript record types stay unchanged.
-- Non-user primary keys are text (legacy Firestore ids are preserved; new rows get a uuid string).
-- User references are uuid = auth.users.id.

create extension if not exists citext;
create extension if not exists pgcrypto;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ── Tenants ─────────────────────────────────────────────────────────────────
create table public.tenants (
  id text primary key,
  name text not null default '',
  status text not null default 'active',
  root_context text,
  domain_name text,
  referral_config jsonb not null default '{}',
  wallet_config jsonb not null default '{}',
  search_config jsonb not null default '{}',
  development_config jsonb not null default '{}',
  bot_config jsonb not null default '{}',
  lead_config jsonb not null default '{}',
  mail_config jsonb not null default '{}',
  competency_framework jsonb not null default '{}',
  landing_config jsonb not null default '{}',
  activation_checklist jsonb not null default '{}',
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── Users (profile row; one account per email across all studios) ───────────
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  legacy_firebase_uid text unique,
  tenant_id text not null,
  email citext not null unique,
  phone_e164 text,
  full_name text not null default '',
  first_name text,
  last_name text,
  user_type text not null check (user_type in ('superadmin', 'company', 'professional', 'individual')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  associated_company_id uuid references public.users (id) on delete set null,
  associated_professional_id uuid references public.users (id) on delete set null,
  company_name text,
  profile_photo_url text,
  profile_completion_percent int not null default 0,
  mandatory_profile_completed boolean not null default false,
  assignment_eligible boolean not null default false,
  public_profile_ready boolean not null default false,
  created_by_user_id uuid,
  created_by_role text,
  last_login_at timestamptz,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index users_tenant_type_idx on public.users (tenant_id, user_type);
create index users_company_idx on public.users (associated_company_id);
create index users_professional_idx on public.users (associated_professional_id);
create index users_phone_idx on public.users (phone_e164);

create table public.invitations (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  email citext not null,
  phone_e164 text,
  first_name text,
  last_name text,
  full_name text,
  user_type text not null,
  company_name text,
  associated_company_id uuid references public.users (id) on delete set null,
  associated_professional_id uuid references public.users (id) on delete set null,
  status text not null default 'pending',
  claimed_user_id uuid references public.users (id) on delete set null,
  claimed_at timestamptz,
  created_by_user_id uuid,
  created_by_role text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index invitations_lookup_idx on public.invitations (tenant_id, email, status, created_at desc);

-- ── Wallets (mutated only through RPC functions, see Phase 5) ───────────────
create table public.wallets (
  id text primary key,
  tenant_id text not null,
  user_id uuid not null references public.users (id) on delete restrict,
  user_type text,
  user_name text,
  available_coins int not null default 0 check (available_coins >= 0),
  total_issued_coins int not null default 0,
  utilized_coins int not null default 0,
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);

create table public.wallet_transactions (
  id text primary key default gen_random_uuid()::text,
  wallet_id text not null references public.wallets (id) on delete restrict,
  tenant_id text not null,
  user_id uuid not null references public.users (id) on delete restrict,
  user_name text,
  user_type text,
  beneficiary_user_id uuid references public.users (id) on delete set null,
  transaction_type text not null,
  source text,
  reason text,
  coins int not null,
  activity_id text,
  activity_type text,
  assignment_id text,
  linked_transaction_id text,
  created_by text,
  idempotency_key text unique,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index wallet_tx_user_idx on public.wallet_transactions (user_id, created_at desc);
create index wallet_tx_wallet_idx on public.wallet_transactions (wallet_id, created_at desc);

create table public.cashout_requests (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  requester_user_id uuid not null references public.users (id) on delete restrict,
  status text not null default 'pending',
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.coin_requests (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  requester_professional_id uuid not null references public.users (id) on delete restrict,
  company_id uuid references public.users (id) on delete set null,
  amount int not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.coin_orders (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  user_id uuid references public.users (id) on delete restrict,
  created_by uuid,
  status text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index coin_orders_user_idx on public.coin_orders (user_id, created_at desc);

-- ── Reference data ──────────────────────────────────────────────────────────
create table public.earning_packages (
  tenant_id text primary key,
  credit_packages jsonb not null default '[]',
  listing_packages jsonb not null default '[]',
  bot_packages jsonb not null default '[]',
  lead_packages jsonb not null default '[]',
  promotion_packages jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id text primary key,
  tenant_id text not null,
  tenant_name text,
  name text not null,
  description text,
  sub_categories jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index categories_tenant_idx on public.categories (tenant_id);

create table public.languages (
  id text primary key,
  items jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

create table public.competency (
  id text primary key,
  tenant_id text not null,
  name text not null,
  sort_order int not null default 0,
  levels jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Legacy single-purpose package collections still referenced by the services (per-package rows).
create table public.coin_packages (id text primary key, tenant_id text, data jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.promotion_packages (id text primary key, tenant_id text, data jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.listing_packages (id text primary key, tenant_id text, data jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.bot_hero_packages (id text primary key, tenant_id text, data jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.bot_knowledge (id text primary key, data jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());

-- ── Content: programs, events, assessments ──────────────────────────────────
create table public.programs (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  tenant_ids text[] not null default '{}',
  name text not null,
  status text,
  publication_state text,
  visibility text,
  catalog_visibility text,
  listing_status text,
  promotion_status text,
  promoted boolean not null default false,
  ownership_scope text,
  owner_entity_id text,
  delivery_type text,
  duration_unit text,
  duration_value int,
  credits_required int not null default 0,
  category_id text,
  sub_category_id text,
  category_name text,
  sub_category_name text,
  topic_ids text[] not null default '{}',
  competency_level int,
  facilitator_name text,
  thumbnail_url text,
  thumbnail_path text,
  promotion_package_id text,
  listing_package_id text,
  available_from timestamptz,
  expires_at timestamptz,
  published_at timestamptz,
  archived_at timestamptz,
  created_by text,
  updated_by text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index programs_tenant_idx on public.programs (tenant_id, status, publication_state);

create table public.events (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  tenant_ids text[] not null default '{}',
  name text not null,
  status text,
  publication_state text,
  visibility text,
  catalog_visibility text,
  listing_status text,
  promotion_status text,
  promoted boolean not null default false,
  ownership_scope text,
  owner_entity_id text,
  event_type text,
  event_source text,
  event_date text,
  event_time text,
  event_date_time timestamptz,
  location_city text,
  location_address text,
  cost int,
  credits_required int not null default 0,
  category_id text,
  sub_category_id text,
  category_name text,
  sub_category_name text,
  topic_ids text[] not null default '{}',
  competency_level int,
  thumbnail_url text,
  thumbnail_path text,
  promotion_package_id text,
  listing_package_id text,
  published_at timestamptz,
  cancelled_at timestamptz,
  archived_at timestamptz,
  created_by text,
  updated_by text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index events_tenant_idx on public.events (tenant_id, status, event_date_time);

create table public.assessments (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  tenant_ids text[] not null default '{}',
  name text not null,
  status text,
  publication_state text,
  visibility text,
  listing_status text,
  promotion_status text,
  promoted boolean not null default false,
  ownership_scope text,
  owner_entity_id text,
  assessment_type text,
  render_style text,
  report_style text,
  category_id text,
  sub_category_id text,
  category_name text,
  sub_category_name text,
  topic_ids text[] not null default '{}',
  competency_level int,
  credits_required int not null default 0,
  question_bank_count int not null default 0,
  questions_per_attempt int,
  assessment_image_url text,
  assessment_image_path text,
  promotion_package_id text,
  listing_package_id text,
  published_at timestamptz,
  created_by text,
  updated_by text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assessments_tenant_idx on public.assessments (tenant_id, status);

create table public.assessment_questions (
  id text primary key default gen_random_uuid()::text,
  assessment_id text not null references public.assessments (id) on delete cascade,
  tenant_id text not null,
  question_text text not null,
  question_type text,
  render_style text,
  scoring_rule text,
  display_order int not null default 0,
  weight int not null default 1,
  is_active boolean not null default true,
  image_url text,
  image_description text,
  options jsonb not null default '[]',
  correct_answers jsonb not null default '[]',
  tags jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assessment_questions_idx on public.assessment_questions (assessment_id, display_order);

-- ── Assignments, attempts, reports ──────────────────────────────────────────
create table public.assignments (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  assigner_id uuid references public.users (id) on delete set null,
  assigner_name text,
  assignee_id uuid references public.users (id) on delete set null,
  assignee_first_name text,
  assignee_last_name text,
  assignee_full_name text,
  assignee_email citext,
  assignee_phone text,
  activity_type text,
  activity_id text,
  activity_title text,
  status text not null default 'assigned',
  credits_required int not null default 0,
  coins_deducted int not null default 0,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assignments_assignee_idx on public.assignments (assignee_id, created_at desc);
create index assignments_assigner_idx on public.assignments (assigner_id, created_at desc);

create table public.assessment_attempts (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  assessment_id text not null references public.assessments (id) on delete restrict,
  assignment_id text references public.assignments (id) on delete set null,
  user_id uuid not null references public.users (id) on delete restrict,
  status text,
  raw_score int,
  questions_served jsonb not null default '[]',
  answers_submitted jsonb not null default '[]',
  raw_result_payload jsonb not null default '{}',
  started_at timestamptz,
  completed_at timestamptz
);
create index assessment_attempts_user_idx on public.assessment_attempts (user_id);

create table public.assessment_reports (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  assessment_id text references public.assessments (id) on delete restrict,
  attempt_id text references public.assessment_attempts (id) on delete set null,
  assignment_id text references public.assignments (id) on delete set null,
  user_id uuid references public.users (id) on delete restrict,
  report_style text,
  report_summary text,
  pdf_url text,
  ai_provider text,
  ai_response_raw text,
  analysis_prompt_used text,
  report_structured_data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index assessment_reports_assignment_idx on public.assessment_reports (assignment_id);

-- ── Cohorts, development plans ──────────────────────────────────────────────
create table public.cohorts (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cohort_members (
  id text primary key default gen_random_uuid()::text,
  cohort_id text references public.cohorts (id) on delete cascade,
  tenant_id text,
  company_id uuid references public.users (id) on delete set null,
  professional_id uuid references public.users (id) on delete set null,
  added_by_user_id uuid references public.users (id) on delete set null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cohort_assignments (
  id text primary key default gen_random_uuid()::text,
  cohort_id text references public.cohorts (id) on delete cascade,
  tenant_id text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- id convention kept: {tenantId}__{subjectUserId}
create table public.development_plans (
  id text primary key,
  tenant_id text not null,
  subject_user_id uuid not null references public.users (id) on delete cascade,
  creator_user_id uuid not null references public.users (id) on delete restrict,
  creator_role text not null check (creator_role in ('company', 'professional', 'individual')),
  subject_role text not null default 'individual' check (subject_role = 'individual'),
  editor_user_ids uuid[] not null default '{}',
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── Referrals, leads, messages ──────────────────────────────────────────────
create table public.referrals (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  referrer_user_id uuid references public.users (id) on delete set null,
  referrer_role text,
  referrer_company_id uuid references public.users (id) on delete set null,
  referrer_name text,
  referred_user_id uuid references public.users (id) on delete set null,
  referred_name text,
  referred_email citext,
  referred_phone text,
  referred_type text,
  source text,
  status text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index referrals_referrer_idx on public.referrals (referrer_user_id, created_at desc);

create table public.lead_unlocks (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  sender_user_id uuid not null references public.users (id) on delete cascade,
  receiver_user_id uuid not null references public.users (id) on delete cascade,
  response_type text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index messages_receiver_idx on public.messages (receiver_user_id, created_at desc);
create index messages_sender_idx on public.messages (sender_user_id, created_at desc);

-- ── Promotions / Bot Hero ───────────────────────────────────────────────────
create table public.program_promotion_requests (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  status text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.bot_hero_requests (
  id text primary key default gen_random_uuid()::text,
  tenant_id text not null,
  professional_id uuid references public.users (id) on delete restrict,
  status text,
  approved_start_date date,
  approved_end_date date,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index bot_hero_requests_prof_idx on public.bot_hero_requests (professional_id, created_at desc);
create index bot_hero_requests_status_idx on public.bot_hero_requests (status, created_at);

-- ── Logs (written by server code with the service role) ─────────────────────
create table public.audit_logs (
  id text primary key default gen_random_uuid()::text,
  tenant_id text,
  actor_id text,
  action_type text not null,
  target_collection text,
  target_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.notification_logs (
  id text primary key default gen_random_uuid()::text,
  tenant_id text,
  notification_type text,
  status text,
  reason text,
  recipient_name text,
  recipient_email text,
  provider_message_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.notification_dispatch_markers (
  id text primary key,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.guest_logs (
  id text primary key,
  tenant_id text not null,
  guest_name text,
  guest_phone text,
  bot_name text,
  category text,
  categories text[] not null default '{}',
  conversation jsonb not null default '[]',
  conversation_count int not null default 0,
  last_conversation_at timestamptz,
  log_date text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- updated_at triggers
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'updated_at'
  loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;
