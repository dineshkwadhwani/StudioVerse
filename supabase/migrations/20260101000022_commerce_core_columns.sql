-- The package collections remain live fallbacks even when currently empty.
-- The cashout wallet transaction reference is handled with the treasury
-- trigger in migration 20. Unknown keys and existing columns stay put.
lock table public.coin_orders, public.coin_requests, public.cashout_requests,
  public.coin_packages, public.listing_packages, public.promotion_packages,
  public.bot_hero_packages in access exclusive mode;

do $$
declare
  spec record;
  field text;
  column_name text;
  column_type text;
  expected_type text;
  invalid boolean;
  additions text;
  assignments text;
  keys text[];
  trigger_state "char";
begin
  for spec in
    select * from (values
      ('coin_orders',
       array['userName','userType','packageId','packageName','razorpayOrderId',
             'razorpayPaymentId','orderSignature','completionSignature'],
       array['credits','priceInr','amountPaise'], array[]::text[], array[]::text[]),
      ('coin_requests',
       array['requesterName','companyName','message','approvalComment','approvedBy','deniedBy',
             'senderTransactionId','recipientTransactionId'],
       array[]::text[], array[]::text[], array['approvedAt','deniedAt']),
      ('cashout_requests',
       array['requesterName','requesterUserType','requesterCompanyName','requesterAssociatedCompanyId',
             'requestComment','approvalComment','denialReason','approvedBy','deniedBy',
             'payoutProvider','payoutStatus','payoutReference','walletId','refundTransactionId'],
       array['creditsRequested','creditCost','cashbackPercentage','minimumCredits','grossAmountRs','payoutAmountRs'],
       array[]::text[], array['approvedAt','deniedAt']),
      ('coin_packages',
       array['name','description','imageUrl','imagePath','status','createdBy','updatedBy'],
       array['credits','priceInr','sortOrder'], array[]::text[], array[]::text[]),
      ('listing_packages',
       array['name','description','imageUrl','imagePath','resourceType','durationUnit','status','createdBy','updatedBy'],
       array['durationValue','costCredits','sortOrder'], array[]::text[], array[]::text[]),
      ('promotion_packages',
       array['name','description','imageUrl','imagePath','resourceType','durationUnit','status','createdBy','updatedBy'],
       array['durationValue','costCredits','sortOrder'], array[]::text[], array[]::text[]),
      ('bot_hero_packages',
       array['name','description','imageUrl','imagePath','durationUnit','createdBy','updatedBy'],
       array['durationValue','credits','sortOrder'], array['active'], array[]::text[])
    ) as s(table_name, text_fields, number_fields, boolean_fields, timestamp_fields)
  loop
    execute format('select exists (select 1 from public.%I where jsonb_typeof(data) <> ''object'')',
                   spec.table_name) into invalid;
    if invalid then
      raise exception 'Expected object data in %', spec.table_name;
    end if;

    additions := '';
    assignments := '';
    keys := spec.text_fields || spec.number_fields || spec.boolean_fields || spec.timestamp_fields;
    foreach field in array keys loop
      column_name := lower(regexp_replace(field, '([a-z0-9])([A-Z])', '\1_\2', 'g'));
      if field = any(spec.text_fields) then
        expected_type := 'string'; column_type := 'text';
      elsif field = any(spec.number_fields) then
        expected_type := 'number'; column_type := 'numeric';
      elsif field = any(spec.boolean_fields) then
        expected_type := 'boolean'; column_type := 'boolean';
      else
        expected_type := 'string'; column_type := 'timestamptz';
      end if;
      execute format(
        'select exists (select 1 from public.%I where data ? %L and jsonb_typeof(data->%L) not in (%L, ''null''))',
        spec.table_name, field, field, expected_type
      ) into invalid;
      if invalid then
        raise exception 'Unexpected JSON value type in %.%', spec.table_name, field;
      end if;
      if column_type = 'timestamptz' then
        execute format(
          'select exists (select 1 from public.%I where data ? %L and jsonb_typeof(data->%L) = ''string'' and data->>%L !~ %L)',
          spec.table_name, field, field, field,
          '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})$'
        ) into invalid;
        if invalid then
          raise exception 'Unexpected timestamp format in %.%', spec.table_name, field;
        end if;
      end if;
      additions := additions || format('%s add column %I %s',
        case when additions = '' then '' else ',' end, column_name, column_type);
      assignments := assignments || format('%s %I = (data->>%L)::%s',
        case when assignments = '' then '' else ',' end, column_name, field, column_type);
    end loop;

    select tgenabled into trigger_state from pg_trigger
      where tgrelid = format('public.%I', spec.table_name)::regclass
        and tgname = 'set_updated_at' and not tgisinternal;
    if trigger_state is distinct from 'O' then
      raise exception 'Unexpected set_updated_at trigger state on %', spec.table_name;
    end if;
    execute format('alter table public.%I %s', spec.table_name, additions);
    execute format('alter table public.%I disable trigger set_updated_at', spec.table_name);
    execute format('update public.%I set %s, data = data - $1', spec.table_name, assignments) using keys;
    execute format('alter table public.%I enable trigger set_updated_at', spec.table_name);
  end loop;
end $$;
