-- Auth bootstrap: invitation claim by email (replaces the Firebase claimInvitation callable).
-- Called only by the server (service role) after the caller's session is verified.
create or replace function public.claim_invitation(p_user_id uuid, p_email text, p_tenant_id text)
returns public.users
language plpgsql security definer set search_path = public as
$$
declare
  v_inv public.invitations;
  v_user public.users;
begin
  select * into v_user from public.users where id = p_user_id;
  if found then
    return v_user;
  end if;

  select * into v_inv from public.invitations
  where tenant_id = p_tenant_id and email = p_email::citext and status = 'pending'
  order by created_at desc limit 1
  for update;
  if not found then
    return null;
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
  ) returning * into v_user;

  update public.invitations
    set status = 'claimed', claimed_user_id = p_user_id, claimed_at = now()
  where id = v_inv.id;

  -- Assignments created for the invitee before they had an account.
  update public.assignments
    set assignee_id = p_user_id
  where tenant_id = v_inv.tenant_id and assignee_id is null and assignee_email = v_inv.email;

  return v_user;
end
$$;

revoke all on function public.claim_invitation(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_invitation(uuid, text, text) to service_role;
