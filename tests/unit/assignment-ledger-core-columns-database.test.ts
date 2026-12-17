import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("assignment and ledger core column migration", () => {
  it("preserves values, rejects incompatible legacy JSON, and keeps treasury behavior", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    let connected = false;
    try {
      await client.connect();
      connected = true;
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        `select count(*)::int as count from information_schema.columns
         where table_schema='public' and (
           (table_name='assignments' and column_name in ('cost','cohort_id','cohort_name','cohort_assignment_id','notes'))
           or (table_name='wallet_transactions' and column_name in ('cashout_treasury_disposition','treasury_utilized_released'))
           or (table_name='cashout_requests' and column_name='wallet_transaction_id')
         )`,
      );
      if (applied.rows[0].count === 8) skip();

      const migration = await readFile(
        "supabase/migrations/20260101000020_assignment_ledger_columns.sql",
        "utf8",
      );
      const tenant = `assignment-ledger-${randomUUID()}`;
      const walletId = `assignment-ledger-wallet-${randomUUID()}`;
      const assignmentId = `assignment-ledger-row-${randomUUID()}`;
      const ledgerId = `assignment-ledger-tx-${randomUUID()}`;
      const userId = randomUUID();
      const email = `${userId}@example.invalid`;
      const userWalletId = `assignment-ledger-user-wallet-${randomUUID()}`;
      const treasuryWalletId = `treasury::${tenant}`;
      const cashoutId = `assignment-ledger-cashout-${randomUUID()}`;
      const requestId = `assignment-ledger-request-${randomUUID()}`;
      const refundId = `assignment-ledger-refund-${randomUUID()}`;

      await client.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
      await client.query(
        `insert into public.wallets (id,tenant_id,user_id,user_type,user_name,available_coins,total_issued_coins,utilized_coins)
         values ($1,$2,null,'superadmin','Test ledger',10,10,0)`,
        [walletId, tenant],
      );

      await client.query("savepoint invalid_assignment_json");
      await client.query(
        "insert into public.assignments (id,tenant_id,data) values ($1,$2,$3::jsonb)",
        [`invalid-assignment-${randomUUID()}`, tenant, JSON.stringify({ cost: "12.5" })],
      );
      await expect(client.query(migration)).rejects.toThrow("Unexpected assignment JSON value type");
      await client.query("rollback to savepoint invalid_assignment_json");

      await client.query("savepoint invalid_ledger_json");
      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,coins,data)
         values ($1,$2,$3,null,'credit',5,$4::jsonb)`,
        [`invalid-ledger-${randomUUID()}`, walletId, tenant, JSON.stringify({ treasuryUtilizedReleased: 1.5 })],
      );
      await expect(client.query(migration)).rejects.toThrow(
        "Unexpected wallet transaction treasury utilization JSON value",
      );
      await client.query("rollback to savepoint invalid_ledger_json");

      await client.query("savepoint noncanonical_ledger_json");
      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,coins,data)
         values ($1,$2,$3,null,'credit',5,'{"treasuryUtilizedReleased":1.0}'::jsonb)`,
        [`noncanonical-ledger-${randomUUID()}`, walletId, tenant],
      );
      await expect(client.query(migration)).rejects.toThrow(
        "Unexpected wallet transaction treasury utilization JSON value",
      );
      await client.query("rollback to savepoint noncanonical_ledger_json");

      await client.query(
        `insert into public.assignments (id,tenant_id,created_at,updated_at,data)
         values ($1,$2,'2026-01-02T03:04:05Z','2026-01-03T04:05:06Z',$3::jsonb)`,
        [assignmentId, tenant, JSON.stringify({
          cost: 12.75,
          cohortId: "legacy-cohort-id",
          cohortName: "Legacy cohort",
          cohortAssignmentId: "legacy-batch-id",
          notes: "Keep this note",
          customExtension: { keep: true },
        })],
      );
      const assignmentBefore = await client.query(
        "select updated_at from public.assignments where id=$1",
        [assignmentId],
      );
      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,data)
         values ($1,$2,$3,null,'credit','assignment',5,$4::jsonb)`,
        [ledgerId, walletId, tenant, JSON.stringify({
          cashoutTreasuryDisposition: "held-v1",
          treasuryUtilizedReleased: 3,
          customExtension: "keep",
        })],
      );

      await client.query("insert into auth.users (id,email) values ($1,$2)", [userId, email]);
      await client.query(
        `insert into public.users (id,tenant_id,email,user_type,full_name)
         values ($1,$2,$3,'individual','Ledger test user')`,
        [userId, tenant, email],
      );
      await client.query(
        `insert into public.wallets (id,tenant_id,user_id,user_type,user_name,available_coins,total_issued_coins,utilized_coins)
         values ($1,$2,$3,'individual','Ledger test user',10,10,0),
                ($4,$2,null,'superadmin','Tenant Treasury',10,13,3)`,
        [userWalletId, tenant, userId, treasuryWalletId],
      );

      await client.query("savepoint invalid_cashout_json");
      await client.query(
        `insert into public.cashout_requests (id,tenant_id,requester_user_id,data)
         values ($1,$2,$3,$4::jsonb)`,
        [`invalid-cashout-${randomUUID()}`, tenant, userId, JSON.stringify({ walletTransactionId: 123 })],
      );
      await expect(client.query(migration)).rejects.toThrow(
        "Unexpected cashout request wallet transaction JSON value type",
      );
      await client.query("rollback to savepoint invalid_cashout_json");

      await client.query("savepoint conflicting_cashout_json");
      await client.query(
        "alter table public.cashout_requests add column if not exists wallet_transaction_id text",
      );
      await client.query(
        `insert into public.cashout_requests
           (id,tenant_id,requester_user_id,wallet_transaction_id,data)
         values ($1,$2,$3,'column-transaction',$4::jsonb)`,
        [`conflicting-cashout-${randomUUID()}`, tenant, userId,
          JSON.stringify({ walletTransactionId: "json-transaction" })],
      );
      await expect(client.query(migration)).rejects.toThrow(
        "Conflicting cashout request column and JSON values",
      );
      await client.query("rollback to savepoint conflicting_cashout_json");

      await client.query(
        `insert into public.cashout_requests (id,tenant_id,requester_user_id,status,data)
         values ($1,$2,$3,'pending',$4::jsonb)`,
        [requestId, tenant, userId, JSON.stringify({ walletTransactionId: cashoutId, keep: "legacy" })],
      );
      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,source,coins)
         values ($1,$2,$3,$4,'debit','cashout',5)`,
        [cashoutId, userWalletId, tenant, userId],
      );
      const cashoutBefore = await client.query(
        "select updated_at from public.cashout_requests where id=$1",
        [requestId],
      );
      const legacyCashout = await client.query(
        `select data from public.cashout_requests where id=$1`,
        [requestId],
      );
      expect(legacyCashout.rows[0].data).toEqual({ walletTransactionId: cashoutId, keep: "legacy" });
      const legacyCashoutDebit = await client.query(
        "select data from public.wallet_transactions where id=$1",
        [cashoutId],
      );
      expect(legacyCashoutDebit.rows[0].data).toEqual({ cashoutTreasuryDisposition: "held-v1" });

      await client.query(migration);
      await client.query(migration);

      const migratedCashoutRequest = await client.query(
        "select wallet_transaction_id,data from public.cashout_requests where id=$1",
        [requestId],
      );
      expect(migratedCashoutRequest.rows[0]).toEqual({
        wallet_transaction_id: cashoutId,
        data: { keep: "legacy" },
      });
      const cashoutAfter = await client.query(
        "select updated_at from public.cashout_requests where id=$1",
        [requestId],
      );
      expect(cashoutAfter.rows[0].updated_at).toEqual(cashoutBefore.rows[0].updated_at);

      const legacyAssignmentId = `assignment-ledger-legacy-guard-${randomUUID()}`;
      const originalLegacyData = {
        cost: 8.5,
        cohortId: "legacy-cohort",
        cohortAssignmentId: "legacy-batch",
      };
      await client.query(
        `insert into public.assignments
           (id,tenant_id,assigner_id,status,credits_required,coins_deducted,
            cost,cohort_id,cohort_assignment_id,data)
         values ($1,$2,$3,'assigned',0,0,null,null,null,$4::jsonb)`,
        [legacyAssignmentId, tenant, userId, JSON.stringify(originalLegacyData)],
      );
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
      await client.query(
        "select set_config('request.headers',$1,true)",
        [JSON.stringify({ "x-studio-id": tenant })],
      );
      const participantUpdate = await client.query(
        "update public.assignments set status='completed' where id=$1 returning id",
        [legacyAssignmentId],
      );
      expect(participantUpdate.rows).toEqual([{ id: legacyAssignmentId }]);

      const protectedMutations: Array<[string, string, string | number]> = [
        ["typed cost", "update public.assignments set cost=$1 where id=$2", 9.5],
        ["typed cohort id", "update public.assignments set cohort_id=$1 where id=$2", "changed-cohort"],
        ["typed cohort assignment id", "update public.assignments set cohort_assignment_id=$1 where id=$2", "changed-batch"],
        ["legacy JSON cost", "update public.assignments set data=data || jsonb_build_object('cost',$1::numeric) where id=$2", 9.5],
        ["legacy JSON cohort id", "update public.assignments set data=data || jsonb_build_object('cohortId',$1::text) where id=$2", "changed-cohort"],
        ["legacy JSON cohort assignment id", "update public.assignments set data=data || jsonb_build_object('cohortAssignmentId',$1::text) where id=$2", "changed-batch"],
      ];
      for (const [field, statement, replacement] of protectedMutations) {
        await client.query("savepoint protected_assignment_field");
        await expect(
          client.query(statement, [replacement, legacyAssignmentId]),
          `Expected ${field} mutation to be rejected`,
        )
          .rejects.toMatchObject({ code: "42501" });
        await client.query("rollback to savepoint protected_assignment_field");
      }
      await client.query("reset role");
      const unchangedLegacyAssignment = await client.query(
        `select cost,cohort_id,cohort_assignment_id,data
         from public.assignments where id=$1`,
        [legacyAssignmentId],
      );
      expect(unchangedLegacyAssignment.rows[0]).toEqual({
        cost: null,
        cohort_id: null,
        cohort_assignment_id: null,
        data: originalLegacyData,
      });

      const assignment = await client.query(
        `select cost,cohort_id,cohort_name,cohort_assignment_id,notes,data,updated_at
         from public.assignments where id=$1`,
        [assignmentId],
      );
      expect(assignment.rows[0]).toEqual({
        cost: "12.75",
        cohort_id: "legacy-cohort-id",
        cohort_name: "Legacy cohort",
        cohort_assignment_id: "legacy-batch-id",
        notes: "Keep this note",
        data: { customExtension: { keep: true } },
        updated_at: assignmentBefore.rows[0].updated_at,
      });

      const ledger = await client.query(
        `select cashout_treasury_disposition,treasury_utilized_released,data
         from public.wallet_transactions where id=$1`,
        [ledgerId],
      );
      expect(ledger.rows[0]).toEqual({
        cashout_treasury_disposition: "held-v1",
        treasury_utilized_released: 3,
        data: { customExtension: "keep" },
      });

      const cashout = await client.query(
        "select cashout_treasury_disposition,data from public.wallet_transactions where id=$1",
        [cashoutId],
      );
      expect(cashout.rows[0]).toEqual({
        cashout_treasury_disposition: "held-v1",
        data: {},
      });

      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,activity_id,linked_transaction_id)
         values ($1,$2,$3,$4,'credit','cashout',5,$5,$6)`,
        [refundId, userWalletId, tenant, userId, requestId, cashoutId],
      );
      const cashoutRefund = await client.query(
        `select id,transaction_type,linked_transaction_id,activity_id
         from public.wallet_transactions where id=$1`,
        [refundId],
      );
      expect(cashoutRefund.rows[0]).toEqual({
        id: refundId,
        transaction_type: "credit",
        linked_transaction_id: cashoutId,
        activity_id: requestId,
      });
      const cashoutTreasuryMarkers = await client.query(
        "select id from public.wallet_transactions where id=any($1::text[])",
        [[`treasury-return-${cashoutId}`, `treasury-reversal-${cashoutId}`]],
      );
      expect(cashoutTreasuryMarkers.rows).toHaveLength(0);
      const heldTreasury = await client.query(
        "select available_coins,utilized_coins from public.wallets where id=$1",
        [treasuryWalletId],
      );
      expect(heldTreasury.rows[0]).toEqual({ available_coins: 10, utilized_coins: 3 });

      const debitId = `assignment-ledger-debit-${randomUUID()}`;
      await client.query(
        `insert into public.wallet_transactions
           (id,wallet_id,tenant_id,user_id,transaction_type,source,coins)
         values ($1,$2,$3,$4,'debit','assignment',5)`,
        [debitId, userWalletId, tenant, userId],
      );
      const treasuryReturn = await client.query(
        `select treasury_utilized_released,data from public.wallet_transactions
         where id=$1`,
        [`treasury-return-${debitId}`],
      );
      expect(treasuryReturn.rows[0]).toEqual({
        treasury_utilized_released: 3,
        data: {},
      });
      const treasuryBalance = await client.query(
        "select available_coins,utilized_coins from public.wallets where id=$1",
        [treasuryWalletId],
      );
      expect(treasuryBalance.rows[0]).toEqual({ available_coins: 15, utilized_coins: 0 });
    } finally {
      if (connected) {
        await client.query("rollback");
        await client.end();
      }
    }
  }, 60_000);

  it("uses typed cashout and treasury metadata after migration", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='cashout_requests' and column_name='wallet_transaction_id'",
      );
      if (!applied.rowCount) skip();
      const tenant = `typed-ledger-${randomUUID()}`;
      const user = randomUUID();
      const wallet = `${tenant}::${user}`;
      const treasury = `treasury::${tenant}`;
      const debit = `cashout-${randomUUID()}`;
      const request = `request-${randomUUID()}`;
      await client.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
      await client.query("insert into auth.users (id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name) values ($1,$2,$3,'individual','Test')",
        [user, tenant, `${user}@example.invalid`],
      );
      await client.query(
        `insert into public.wallets (id,tenant_id,user_id,user_type,available_coins,total_issued_coins,utilized_coins)
         values ($1,$2,$3,'individual',10,10,0),($4,$2,null,'superadmin',10,13,3)`,
        [wallet, tenant, user, treasury],
      );
      await client.query(
        `insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins)
         values ($1,$2,$3,$4,'debit','cashout',5)`, [debit, wallet, tenant, user],
      );
      await client.query(
        "insert into public.cashout_requests (id,tenant_id,requester_user_id,status,wallet_transaction_id) values ($1,$2,$3,'pending',$4)",
        [request, tenant, user, debit],
      );
      await client.query(
        `insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,activity_id,linked_transaction_id)
         values ($1,$2,$3,$4,'credit','cashout',5,$5,$6)`,
        [`refund-${randomUUID()}`, wallet, tenant, user, request, debit],
      );
      const held = await client.query(
        "select cashout_treasury_disposition,data from public.wallet_transactions where id=$1", [debit],
      );
      expect(held.rows[0]).toEqual({ cashout_treasury_disposition: "held-v1", data: {} });

      const purchase = `purchase-${randomUUID()}`;
      await client.query(
        `insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins)
         values ($1,$2,$3,$4,'debit','promotion',5)`, [purchase, wallet, tenant, user],
      );
      const returned = await client.query(
        "select treasury_utilized_released,data from public.wallet_transactions where id=$1",
        [`treasury-return-${purchase}`],
      );
      expect(returned.rows[0]).toEqual({ treasury_utilized_released: 3, data: {} });
      await client.query("savepoint mismatched_refund");
      await expect(client.query(
        `insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,linked_transaction_id)
         values ($1,$2,$3,$4,'credit','bot-hero',5,$5)`,
        [`bad-refund-${randomUUID()}`, wallet, tenant, user, purchase],
      )).rejects.toMatchObject({ code: "23514" });
      await client.query("rollback to savepoint mismatched_refund");
      await client.query(
        `insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,linked_transaction_id)
         values ($1,$2,$3,$4,'credit','promotion',5,$5)`,
        [`refund-${randomUUID()}`, wallet, tenant, user, purchase],
      );
      const balance = await client.query("select available_coins,utilized_coins from public.wallets where id=$1", [treasury]);
      expect(balance.rows[0]).toEqual({ available_coins: 10, utilized_coins: 3 });

      const assignment = `assignment-${randomUUID()}`;
      await client.query(
        "insert into public.assignments (id,tenant_id,assigner_id,status,credits_required,coins_deducted) values ($1,$2,$3,'assigned',0,0)",
        [assignment, tenant, user],
      );
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      await client.query("select set_config('request.headers',$1,true)", [JSON.stringify({ "x-studio-id": tenant })]);
      await client.query("update public.assignments set status='completed' where id=$1", [assignment]);
      for (const statement of [
        "update public.assignments set cost=1 where id=$1",
        "update public.assignments set data=data || '{\"cost\":1}'::jsonb where id=$1",
        "update public.assignments set cohort_id='changed' where id=$1",
        "update public.assignments set data=data || '{\"cohortId\":\"changed\"}'::jsonb where id=$1",
      ]) {
        await client.query("savepoint forbidden_assignment_change");
        await expect(client.query(statement, [assignment])).rejects.toMatchObject({ code: "42501" });
        await client.query("rollback to savepoint forbidden_assignment_change");
      }
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);
});
