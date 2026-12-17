-- Assignment batches are idempotency records, so reject unexpected legacy types.
do $$
declare invalid boolean;
begin
  select exists (
    select 1 from public.cohort_assignments c
    cross join unnest(array['cohortName','activityType','activityId','activityTitle','assignerId','assignerName']) k
    where c.data ? k and jsonb_typeof(c.data->k) not in ('string', 'null')
  ) or exists (
    select 1 from public.cohort_assignments c
    cross join unnest(array['perMemberCredits','memberCount','totalCoinsDeducted']) k
    where c.data ? k and jsonb_typeof(c.data->k) not in ('number', 'null')
  ) into invalid;
  if invalid then
    raise exception 'Unexpected cohort assignment JSON value type';
  end if;
end $$;

alter table public.cohort_assignments
  add column cohort_name text,
  add column activity_type text,
  add column activity_id text,
  add column activity_title text,
  add column assigner_id text,
  add column assigner_name text,
  add column per_member_credits integer,
  add column member_count integer,
  add column total_coins_deducted integer;

alter table public.cohort_assignments disable trigger set_updated_at;
update public.cohort_assignments set
  cohort_name = data->>'cohortName',
  activity_type = data->>'activityType',
  activity_id = data->>'activityId',
  activity_title = data->>'activityTitle',
  assigner_id = data->>'assignerId',
  assigner_name = data->>'assignerName',
  per_member_credits = (data->>'perMemberCredits')::integer,
  member_count = (data->>'memberCount')::integer,
  total_coins_deducted = (data->>'totalCoinsDeducted')::integer,
  data = data - array['cohortName','activityType','activityId','activityTitle','assignerId',
    'assignerName','perMemberCredits','memberCount','totalCoinsDeducted'];
alter table public.cohort_assignments enable trigger set_updated_at;
