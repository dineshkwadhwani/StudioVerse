-- A debit may be refunded at most once, even when two decisions race.
lock table public.wallet_transactions in share row exclusive mode;
do $$
begin
  if exists (
    select 1 from public.wallet_transactions
    where user_id is not null and lower(transaction_type) = 'credit'
      and lower(coalesce(source, '')) in ('cashout', 'promotion', 'bot-hero')
      and linked_transaction_id is not null
    group by linked_transaction_id having count(*) > 1
  ) then
    raise exception 'Duplicate linked refunds require reconciliation before this migration';
  end if;
end $$;
create unique index wallet_transactions_one_linked_refund_idx
  on public.wallet_transactions (linked_transaction_id)
  where user_id is not null and lower(transaction_type) = 'credit'
    and lower(coalesce(source, '')) in ('cashout', 'promotion', 'bot-hero')
    and linked_transaction_id is not null;

create or replace function app.return_debits_to_treasury()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_coins integer := greatest(0, coalesce(new.coins, 0));
  v_source text := lower(coalesce(new.source, ''));
  v_type text := lower(coalesce(new.transaction_type, ''));
  v_treasury_id text := 'treasury::' || coalesce(new.tenant_id, '');
  v_owner text;
  v_scope text;
  v_owner_member public.tenant_memberships%rowtype;
  v_original public.wallet_transactions%rowtype;
  v_return public.wallet_transactions%rowtype;
  v_wallet_user uuid;
  v_wallet_type text;
  v_wallet_name text;
  v_wallet_id text;
  v_opening integer;
  v_released integer;
  v_marker text;
  v_affected integer;
  v_legacy boolean;
begin
  if coalesce(new.tenant_id, '') = '' or v_coins <= 0 or new.wallet_id = v_treasury_id then
    return new;
  end if;

  -- A cashout is a hold until a decision, not earned platform revenue.
  if v_type = 'debit' and v_source = 'cashout' then
    update public.wallet_transactions
      set data = data || jsonb_build_object('cashoutTreasuryDisposition', 'held-v1')
      where id = new.id;
    return new;
  end if;

  -- Refunds reverse exactly one verified debit and, where applicable, its
  -- matching treasury return. The transaction aborts if funds are unavailable.
  if v_type = 'credit' and new.user_id is not null and v_source in ('cashout', 'promotion', 'bot-hero') then
    if new.linked_transaction_id is null or new.linked_transaction_id = new.id then
      raise exception 'Refund requires its original debit' using errcode = '23514';
    end if;
    select * into v_original from public.wallet_transactions
      where id = new.linked_transaction_id for update;
    if not found or v_original.tenant_id is distinct from new.tenant_id
       or v_original.wallet_id is distinct from new.wallet_id
       or v_original.user_id is distinct from new.user_id
       or v_original.coins is distinct from new.coins
       or lower(v_original.transaction_type) <> 'debit'
       or lower(coalesce(v_original.source, '')) <> v_source
       or (v_original.activity_id is distinct from new.activity_id and not (
         v_source = 'cashout' and v_original.activity_id is null and exists (
           select 1 from public.cashout_requests r
           where r.id = new.activity_id and r.tenant_id = new.tenant_id
             and r.requester_user_id = new.user_id and r.status = 'pending'
             and r.data->>'walletTransactionId' = v_original.id
         ))) then
      raise exception 'Refund does not match the original debit' using errcode = '23514';
    end if;
    select * into v_return from public.wallet_transactions where id = 'treasury-return-' || v_original.id;
    if not found then
      if v_source = 'cashout' and v_original.data->>'cashoutTreasuryDisposition' = 'held-v1' then
        return new;
      end if;
      raise exception 'Treasury return is missing; reconcile the original debit before refund' using errcode = '23514';
    end if;
    if v_return.wallet_id <> v_treasury_id or v_return.tenant_id <> new.tenant_id
       or v_return.user_id is not null or lower(v_return.transaction_type) <> 'credit'
       or v_return.coins <> v_coins or v_return.linked_transaction_id is distinct from v_original.id then
      raise exception 'Treasury return does not match the original debit' using errcode = '23514';
    end if;
    v_legacy := not (v_return.data ? 'treasuryUtilizedReleased');
    if not v_legacy and (jsonb_typeof(v_return.data->'treasuryUtilizedReleased') <> 'number'
      or (v_return.data->>'treasuryUtilizedReleased') !~ '^[0-9]+$'
      or (v_return.data->>'treasuryUtilizedReleased')::numeric > v_coins) then
      raise exception 'Treasury return metadata is invalid' using errcode = '23514';
    end if;
    v_released := case when v_legacy then 0 else (v_return.data->>'treasuryUtilizedReleased')::integer end;
    update public.wallets set available_coins = available_coins - v_coins,
      utilized_coins = utilized_coins + v_released, updated_by = 'system'
      where id = v_treasury_id and tenant_id = new.tenant_id and user_id is null
        and available_coins >= v_coins;
    get diagnostics v_affected = row_count;
    if v_affected <> 1 then
      raise exception 'Treasury cannot fund the refund' using errcode = '23514';
    end if;
    insert into public.wallet_transactions
      (id, wallet_id, tenant_id, user_id, user_name, user_type, transaction_type, source,
       reason, coins, linked_transaction_id, created_by, data)
    values ('treasury-reversal-' || v_original.id, v_treasury_id, new.tenant_id, null,
      'Tenant Treasury', 'superadmin', 'debit', v_source, 'Treasury reversal for refund ' || new.id,
      v_coins, new.id, 'system', jsonb_build_object('originalDebitId', v_original.id,
        'legacyUtilizedReconciliationRequired', v_legacy));
    return new;
  end if;

  if v_type <> 'debit' then return new; end if;

  -- A creator-owned item must belong to, or explicitly be shared with, the
  -- debit's studio. Never resolve a creator's role via the shared users row.
  if v_source = 'assignment' and coalesce(new.activity_type, '') <> '' and coalesce(new.activity_id, '') <> '' then
    case lower(new.activity_type)
      when 'program' then
        select owner_entity_id, ownership_scope into v_owner, v_scope from public.programs
          where id = new.activity_id and (tenant_id = new.tenant_id or new.tenant_id = any(tenant_ids));
      when 'event' then
        select owner_entity_id, ownership_scope into v_owner, v_scope from public.events
          where id = new.activity_id and (tenant_id = new.tenant_id or new.tenant_id = any(tenant_ids));
      when 'assessment' then
        select owner_entity_id, ownership_scope into v_owner, v_scope from public.assessments
          where id = new.activity_id and (tenant_id = new.tenant_id or new.tenant_id = any(tenant_ids));
      else null;
    end case;
    if lower(new.activity_type) in ('program', 'event', 'assessment') and not found then
      raise exception 'Assignment activity is not available in this studio' using errcode = '23514';
    end if;
    if coalesce(v_owner, '') <> '' and coalesce(v_scope, '') <> 'platform'
       and v_owner <> coalesce(new.user_id::text, '') then
      select m.* into v_owner_member from public.tenant_memberships m
        where m.user_id::text = v_owner and m.tenant_id = new.tenant_id and m.status = 'active'
        for share;
      if not found then
        raise exception 'Creator does not have an active studio membership' using errcode = '23514';
      end if;
      v_wallet_user := v_owner_member.user_id;
      v_wallet_type := v_owner_member.user_type;
      if v_wallet_type = 'professional' and v_owner_member.associated_company_id is not null then
        select m.user_id into v_wallet_user from public.tenant_memberships m
          where m.user_id = v_owner_member.associated_company_id and m.tenant_id = new.tenant_id
            and m.status = 'active' and m.user_type = 'company'
          for share;
        if not found then
          raise exception 'Creator company does not have an active studio membership' using errcode = '23514';
        end if;
        v_wallet_type := 'company';
      end if;
      select coalesce(nullif(trim(full_name), ''), 'Creator') into v_wallet_name from public.users where id = v_wallet_user;
      select id into v_wallet_id from public.wallets where tenant_id = new.tenant_id and user_id = v_wallet_user;
      if v_wallet_id is null then v_wallet_id := new.tenant_id || '::' || v_wallet_user::text; end if;
      insert into public.wallets (id, tenant_id, user_id, user_type, user_name, created_by, updated_by)
        values (v_wallet_id, new.tenant_id, v_wallet_user, v_wallet_type, v_wallet_name, 'system', 'system')
        on conflict (id) do nothing;
      if not exists (select 1 from public.wallets where id = v_wallet_id and tenant_id = new.tenant_id and user_id = v_wallet_user) then
        raise exception 'Creator wallet identity mismatch' using errcode = '23514';
      end if;
      v_marker := 'creator-earning-' || new.id;
      insert into public.wallet_transactions
        (id, wallet_id, tenant_id, user_id, user_name, user_type, transaction_type, source, reason,
         coins, activity_id, activity_type, linked_transaction_id, created_by, data)
      values (v_marker, v_wallet_id, new.tenant_id, v_wallet_user, v_wallet_name, v_wallet_type,
        'credit', 'assignment', 'Creator earnings from ' || lower(new.activity_type) || ' assignment',
        v_coins, new.activity_id, lower(new.activity_type), new.id, 'system', jsonb_build_object('creatorUserId', v_owner))
      on conflict (id) do nothing;
      get diagnostics v_affected = row_count;
      if v_affected = 0 then
        if not exists (select 1 from public.wallet_transactions where id = v_marker and wallet_id = v_wallet_id
          and tenant_id = new.tenant_id and user_id = v_wallet_user and coins = v_coins
          and transaction_type = 'credit' and linked_transaction_id = new.id) then
          raise exception 'Creator earnings marker mismatch' using errcode = '23514';
        end if;
        return new;
      end if;
      update public.wallets set total_issued_coins = total_issued_coins + v_coins,
        available_coins = available_coins + v_coins, updated_by = 'system' where id = v_wallet_id;
      return new;
    end if;
  end if;

  v_opening := app.tenant_opening_coins(new.tenant_id);
  insert into public.wallets (id, tenant_id, user_id, user_type, user_name, total_issued_coins,
    available_coins, utilized_coins, created_by, updated_by)
  values (v_treasury_id, new.tenant_id, null, 'superadmin', 'Tenant Treasury', v_opening, v_opening, 0, 'system', 'system')
  on conflict (id) do nothing;
  select least(utilized_coins, v_coins) into v_released from public.wallets
    where id = v_treasury_id and tenant_id = new.tenant_id and user_id is null for update;
  if not found then raise exception 'Treasury wallet identity mismatch' using errcode = '23514'; end if;
  v_marker := 'treasury-return-' || new.id;
  insert into public.wallet_transactions
    (id, wallet_id, tenant_id, user_id, user_name, user_type, transaction_type, source,
     reason, coins, linked_transaction_id, created_by, data)
  values (v_marker, v_treasury_id, new.tenant_id, null, 'Tenant Treasury', 'superadmin', 'credit',
    coalesce(nullif(v_source, ''), 'assignment'), 'Treasury return for debit ' || new.id,
    v_coins, new.id, 'system', jsonb_build_object('treasuryUtilizedReleased', v_released))
  on conflict (id) do nothing;
  get diagnostics v_affected = row_count;
  if v_affected = 0 then
    if not exists (select 1 from public.wallet_transactions where id = v_marker and wallet_id = v_treasury_id
      and tenant_id = new.tenant_id and user_id is null and coins = v_coins
      and transaction_type = 'credit' and linked_transaction_id = new.id) then
      raise exception 'Treasury return marker mismatch' using errcode = '23514';
    end if;
    return new;
  end if;
  update public.wallets set available_coins = available_coins + v_coins,
    utilized_coins = utilized_coins - v_released, updated_by = 'system' where id = v_treasury_id;
  return new;
end $$;
