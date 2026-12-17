-- Scalar business fields used by the current services. Nested plan and
-- placement snapshots stay in JSON to preserve the document-store contract.
create temporary table normalization_fields (
  table_name text not null,
  json_key text not null,
  column_name text not null,
  sql_type text not null,
  json_type text not null
) on commit drop;

insert into normalization_fields values
  ('bot_hero_requests','professionalName','professional_name','text','string'),
  ('bot_hero_requests','professionalAvatar','professional_avatar','text','string'),
  ('bot_hero_requests','packageId','package_id','text','string'),
  ('bot_hero_requests','packageName','package_name','text','string'),
  ('bot_hero_requests','durationValue','duration_value','integer','number'),
  ('bot_hero_requests','durationUnit','duration_unit','text','string'),
  ('bot_hero_requests','credits','credits','integer','number'),
  ('bot_hero_requests','walletTransactionId','wallet_transaction_id','text','string'),
  ('bot_hero_requests','preferredStartDate','preferred_start_date','text','string'),
  ('bot_hero_requests','approvedBy','approved_by','text','string'),
  ('bot_hero_requests','approvedAt','approved_at','timestamptz','string'),
  ('bot_hero_requests','deniedBy','denied_by','text','string'),
  ('bot_hero_requests','deniedAt','denied_at','timestamptz','string'),
  ('bot_hero_requests','denialReason','denial_reason','text','string'),
  ('bot_hero_requests','refundTransactionId','refund_transaction_id','text','string'),
  ('bot_hero_requests','requestedAt','requested_at','timestamptz','string'),
  ('development_plans','creatorName','creator_name','text','string'),
  ('development_plans','subjectName','subject_name','text','string'),
  ('development_plans','objectiveStatus','objective_status','text','string'),
  ('lead_unlocks','unlockerUserId','unlocker_user_id','text','string'),
  ('lead_unlocks','unlockerUserType','unlocker_user_type','text','string'),
  ('lead_unlocks','leadUserId','lead_user_id','text','string'),
  ('lead_unlocks','leadUserType','lead_user_type','text','string'),
  ('lead_unlocks','feeCoins','fee_coins','numeric','number'),
  ('lead_unlocks','walletTransactionId','wallet_transaction_id','text','string'),
  ('messages','studioType','studio_type','text','string'),
  ('messages','senderUserType','sender_user_type','text','string'),
  ('messages','senderName','sender_name','text','string'),
  ('messages','senderEmail','sender_email','text','string'),
  ('messages','receiverUserType','receiver_user_type','text','string'),
  ('messages','receiverName','receiver_name','text','string'),
  ('messages','receiverEmail','receiver_email','text','string'),
  ('messages','templateKey','template_key','text','string'),
  ('messages','subject','subject','text','string'),
  ('messages','body','body','text','string'),
  ('messages','isLocked','is_locked','boolean','boolean'),
  ('messages','unlockedAt','unlocked_at','timestamptz','string'),
  ('messages','unlockFeeCoins','unlock_fee_coins','numeric','number'),
  ('messages','unlockTransactionId','unlock_transaction_id','text','string'),
  ('messages','readAt','read_at','timestamptz','string'),
  ('messages','respondedAt','responded_at','timestamptz','string'),
  ('notification_dispatch_markers','notificationType','notification_type','text','string'),
  ('notification_dispatch_markers','tenantId','tenant_id','text','string'),
  ('notification_dispatch_markers','requestId','request_id','text','string'),
  ('notification_dispatch_markers','resourceType','resource_type','text','string'),
  ('notification_dispatch_markers','resourceId','resource_id','text','string'),
  ('notification_dispatch_markers','windowDays','window_days','integer','number'),
  ('notification_dispatch_markers','approvedEndDate','approved_end_date','text','string'),
  ('notification_dispatch_markers','promotionEndDate','promotion_end_date','text','string'),
  ('notification_dispatch_markers','listingEndDate','listing_end_date','text','string'),
  ('notification_dispatch_markers','recipientEmail','recipient_email','text','string'),
  ('notification_dispatch_markers','recipientName','recipient_name','text','string'),
  ('notification_dispatch_markers','providerMessageId','provider_message_id','text','string'),
  ('notification_dispatch_markers','dispatchedAt','dispatched_at','timestamptz','string'),
  ('referrals','joinedAt','joined_at','timestamptz','string'),
  ('referrals','joinedUserId','joined_user_id','text','string'),
  ('referrals','reminderSentAt','reminder_sent_at','timestamptz','string'),
  ('referrals','updatedBy','updated_by','text','string');

insert into normalization_fields
select t.table_name, f.json_key, f.column_name, f.sql_type, f.json_type
from (values ('programs'), ('events'), ('assessments')) as t(table_name)
cross join (values
  ('listingChargeTxId','listing_charge_tx_id','text','string'),
  ('listingApprovedBy','listing_approved_by','text','string'),
  ('promotionChargeTxId','promotion_charge_tx_id','text','string'),
  ('promotionRequestedBy','promotion_requested_by','text','string'),
  ('promotionApprovedBy','promotion_approved_by','text','string'),
  ('promotionApprovedAt','promotion_approved_at','timestamptz','string'),
  ('promotionStartsAt','promotion_starts_at','timestamptz','string'),
  ('promotionEndsAt','promotion_ends_at','timestamptz','string'),
  ('promotionDeniedBy','promotion_denied_by','text','string'),
  ('promotionDeniedAt','promotion_denied_at','timestamptz','string'),
  ('promotionRefundTransactionId','promotion_refund_transaction_id','text','string')
) as f(json_key, column_name, sql_type, json_type);

do $$
declare
  t record;
  f record;
  invalid boolean;
  expression text;
  timestamp_trigger_state "char";
begin
  for t in select distinct table_name from normalization_fields order by table_name loop
    execute format('lock table public.%I in access exclusive mode', t.table_name);
    for f in select * from normalization_fields where table_name = t.table_name loop
      execute format(
        'select exists (select 1 from public.%I where data ? %L and jsonb_typeof(data->%L) not in (%L, ''null''))',
        t.table_name, f.json_key, f.json_key, f.json_type
      ) into invalid;
      if invalid then
        raise exception 'Unexpected JSON value type in %.%', t.table_name, f.json_key;
      end if;
      execute format('alter table public.%I add column %I %s', t.table_name, f.column_name, f.sql_type);
    end loop;

    select tgenabled into timestamp_trigger_state from pg_trigger
      where tgrelid = format('public.%I', t.table_name)::regclass
        and tgname = 'set_updated_at' and not tgisinternal;
    if timestamp_trigger_state is not null and timestamp_trigger_state <> 'O' then
      raise exception 'Unexpected set_updated_at trigger state on %', t.table_name;
    end if;
    if timestamp_trigger_state = 'O' then
      execute format('alter table public.%I disable trigger set_updated_at', t.table_name);
    end if;

    for f in select * from normalization_fields where table_name = t.table_name loop
      expression := format('(data->>%L)::%s', f.json_key, f.sql_type);
      execute format('update public.%I set %I = %s, data = data - %L where data ? %L',
        t.table_name, f.column_name, expression, f.json_key, f.json_key);
    end loop;
    if timestamp_trigger_state = 'O' then
      execute format('alter table public.%I enable trigger set_updated_at', t.table_name);
    end if;
  end loop;
end $$;
