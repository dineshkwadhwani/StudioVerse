-- Port of the returnDebitsToTreasury Cloud Function (Firestore onCreate trigger on walletTransactions).
-- Every user debit is returned to the tenant treasury, or credited to the content creator for
-- creator-owned assignment activities. Marker rows (ids 'treasury-return-<tx>' / 'creator-earning-<tx>')
-- keep it idempotent. ETL/backfill loads must run with session_replication_role = replica to skip it.

create or replace function app.tenant_opening_coins(p_tenant_id text)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select greatest(0, coalesce(
    nullif(floor((select (wallet_config->>'superAdminOpeningCoins')::numeric from public.tenants where id = p_tenant_id)), null)::int,
    100000));
$$;

create or replace function app.return_debits_to_treasury()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_coins int := greatest(0, coalesce(new.coins, 0));
  v_source text := lower(coalesce(new.source, ''));
  v_norm_source text;
  v_treasury_id text := 'treasury::' || coalesce(new.tenant_id, '');
  v_owner text;
  v_owner_user public.users%rowtype;
  v_company public.users%rowtype;
  v_wallet_user uuid;
  v_wallet_type text;
  v_wallet_name text;
  v_wallet_id text;
  v_opening int;
  v_marker text;
begin
  if coalesce(new.tenant_id, '') = '' or lower(new.transaction_type) <> 'debit' or v_coins <= 0 then
    return new;
  end if;
  if new.wallet_id = v_treasury_id or lower(coalesce(new.user_type, '')) = 'superadmin' then
    return new;
  end if;

  v_norm_source := case when v_source in ('registration','referral','assignment','promotion','manual_offline_allocation','cashout')
                        then v_source else 'assignment' end;

  -- Creator-owned content assigned by someone else: earnings go to the creator (or their company).
  if v_source = 'assignment' and coalesce(new.activity_type, '') <> '' and coalesce(new.activity_id, '') <> '' then
    v_owner := case lower(new.activity_type)
      when 'program' then (select owner_entity_id from public.programs where id = new.activity_id)
      when 'event' then (select owner_entity_id from public.events where id = new.activity_id)
      when 'assessment' then (select owner_entity_id from public.assessments where id = new.activity_id)
      else null end;

    if coalesce(v_owner, '') <> '' and v_owner <> coalesce(new.user_id::text, '') then
      v_marker := 'creator-earning-' || new.id;
      if exists (select 1 from public.wallet_transactions where id = v_marker) then
        return new;
      end if;

      select * into v_owner_user from public.users where id::text = v_owner and tenant_id = new.tenant_id;
      if found then
        v_wallet_user := v_owner_user.id;
        v_wallet_type := v_owner_user.user_type;
        v_wallet_name := coalesce(nullif(trim(v_owner_user.full_name), ''), 'Creator');

        if v_owner_user.user_type = 'professional' and v_owner_user.associated_company_id is not null then
          select * into v_company from public.users
            where id = v_owner_user.associated_company_id and tenant_id = new.tenant_id;
          if found then
            v_wallet_user := v_company.id;
            v_wallet_type := 'company';
            v_wallet_name := coalesce(nullif(trim(v_company.full_name), ''), v_wallet_name);
          end if;
        end if;

        select id into v_wallet_id from public.wallets where tenant_id = new.tenant_id and user_id = v_wallet_user;
        if v_wallet_id is null then
          v_wallet_id := new.tenant_id || '::' || v_wallet_user::text;
        end if;

        insert into public.wallets (id, tenant_id, user_id, user_type, user_name, total_issued_coins, available_coins, utilized_coins, created_by, updated_by)
        values (v_wallet_id, new.tenant_id, v_wallet_user, v_wallet_type, v_wallet_name, v_coins, v_coins, 0, 'system', 'system')
        on conflict (id) do update
          set total_issued_coins = public.wallets.total_issued_coins + v_coins,
              available_coins = public.wallets.available_coins + v_coins,
              updated_by = 'system';

        insert into public.wallet_transactions
          (id, wallet_id, tenant_id, user_id, user_name, user_type, transaction_type, source, reason, coins, activity_id, activity_type, linked_transaction_id, created_by, data)
        values
          (v_marker, v_wallet_id, new.tenant_id, v_wallet_user, v_wallet_name, v_wallet_type, 'credit', 'assignment',
           'Creator earnings from ' || lower(new.activity_type) || ' assignment', v_coins, new.activity_id, lower(new.activity_type), new.id, 'system',
           jsonb_build_object('creatorUserId', v_owner))
        on conflict (id) do nothing;
        return new;
      end if;
    end if;
  end if;

  -- Platform-owned content: return the coins to the tenant treasury.
  v_marker := 'treasury-return-' || new.id;
  if exists (select 1 from public.wallet_transactions where id = v_marker) then
    return new;
  end if;

  v_opening := app.tenant_opening_coins(new.tenant_id);

  insert into public.wallets (id, tenant_id, user_id, user_type, user_name, total_issued_coins, available_coins, utilized_coins, created_by, updated_by)
  values (v_treasury_id, new.tenant_id, null, 'superadmin', 'Tenant Treasury', v_opening, v_opening + v_coins, 0, 'system', 'system')
  on conflict (id) do update
    set available_coins = public.wallets.available_coins + v_coins,
        utilized_coins = greatest(0, public.wallets.utilized_coins - v_coins),
        updated_by = 'system';

  insert into public.wallet_transactions
    (id, wallet_id, tenant_id, user_id, user_name, user_type, transaction_type, source, reason, coins, linked_transaction_id, created_by)
  values
    (v_marker, v_treasury_id, new.tenant_id, null, 'Tenant Treasury', 'superadmin', 'credit', v_norm_source,
     'Treasury return for debit ' || new.id, v_coins, new.id, 'system')
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists return_debits_to_treasury on public.wallet_transactions;
create trigger return_debits_to_treasury
  after insert on public.wallet_transactions
  for each row execute function app.return_debits_to_treasury();
