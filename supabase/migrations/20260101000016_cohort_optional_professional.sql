-- Keep the trusted save/claim authorization unchanged; activation depends only on member count.
do $$
declare
  definition text;
  previous text;
  replacement text;
begin
  select pg_get_functiondef(
    'public.save_cohort_with_memberships(uuid,text,text,text,uuid,text[],jsonb)'::regprocedure
  ) into definition;
  previous := 'case when p_professional_id is null then ''inactive'' else ''active'' end';
  replacement := 'case when cardinality(p_member_ids) >= 2 then ''active'' else ''inactive'' end';
  if position(previous in definition) > 0 then
    execute replace(definition, previous, replacement);
  elsif position(replacement in definition) = 0 then
    raise exception 'Unexpected cohort save definition; activation migration cannot be applied safely';
  end if;

  select pg_get_functiondef('app.link_claimed_cohort_invitation()'::regprocedure) into definition;
  previous := 'v_count >= 2 and v_row.cohort_data->>''professionalId'' is not null';
  replacement := 'v_count >= 2';
  if position(previous in definition) > 0 then
    execute replace(definition, previous, replacement);
  elsif position('case when v_count >= 2 then' in definition) = 0 then
    raise exception 'Unexpected cohort claim definition; activation migration cannot be applied safely';
  end if;
end $$;

-- Repair existing cohorts from their persisted members, including unassigned cohorts.
with counts as (
  select c.id, count(distinct nullif(cm.data->>'individualUserId', '')) as member_count
  from public.cohorts c
  left join public.cohort_members cm on cm.cohort_id = c.id and cm.tenant_id = c.tenant_id
  group by c.id
), corrected as (
  select id, jsonb_build_object(
    'memberCount', member_count,
    'status', case when member_count >= 2 then 'active' else 'inactive' end
  ) as values
  from counts
)
update public.cohorts c
set data = c.data || corrected.values
from corrected
where c.id = corrected.id
  and (c.data->'memberCount' is distinct from corrected.values->'memberCount'
    or c.data->'status' is distinct from corrected.values->'status');
