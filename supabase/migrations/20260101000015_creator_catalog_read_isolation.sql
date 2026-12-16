-- Private creator content is available only within the selected studio to its
-- owner, their associated company/professional, and explicit assignees.
create function app.can_read_creator_catalog(
  p_tenant text, p_tenants text[], p_owner text, p_creator text,
  p_activity_type text, p_activity_id text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.is_superadmin() or exists (
    select 1 from public.tenant_memberships viewer
    where viewer.user_id = auth.uid() and viewer.status = 'active'
      and app.selected_tenant(viewer.tenant_id)
      and (viewer.tenant_id = p_tenant or viewer.tenant_id = any(coalesce(p_tenants, '{}'::text[])))
      and (
        p_owner = viewer.user_id::text or p_creator = viewer.user_id::text
        or (viewer.user_type = 'professional' and viewer.associated_company_id::text = p_owner and exists (
          select 1 from public.tenant_memberships owner
          where owner.tenant_id = viewer.tenant_id and owner.user_id = viewer.associated_company_id
            and owner.status = 'active' and owner.user_type = 'company'
        ))
        or (viewer.user_type = 'company' and exists (
          select 1 from public.tenant_memberships owner
          where owner.tenant_id = viewer.tenant_id and owner.user_id::text = p_owner
            and owner.status = 'active' and owner.user_type = 'professional'
            and owner.associated_company_id = viewer.user_id
        ))
        or exists (
          select 1 from public.assignments assignment
          where assignment.tenant_id = viewer.tenant_id and assignment.assignee_id = viewer.user_id
            and assignment.activity_type = p_activity_type and assignment.activity_id = p_activity_id
        )
      )
  )
$$;
revoke all on function app.can_read_creator_catalog(text, text[], text, text, text, text) from public, anon;
grant execute on function app.can_read_creator_catalog(text, text[], text, text, text, text) to authenticated, service_role;

drop policy programs_select on public.programs;
drop policy events_select on public.events;
do $$
declare t text;
begin
  foreach t in array array['programs', 'events'] loop
    execute format(
      'create policy catalog_public_select on public.%I for select to anon, authenticated using (status = ''published'' and visibility = ''public'' and coalesce(catalog_visibility, ''tenant_wide'') = ''tenant_wide'')', t
    );
    execute format(
      'create policy catalog_creator_select on public.%I for select to authenticated using (app.can_read_creator_catalog(tenant_id, tenant_ids, owner_entity_id, created_by, %L, id))', t,
      case t when 'programs' then 'program' else 'event' end
    );
  end loop;
end $$;
