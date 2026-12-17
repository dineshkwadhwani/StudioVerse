import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
const specs = {
  coin_orders: {
    text: ["userName", "userType", "packageId", "packageName", "razorpayOrderId", "razorpayPaymentId", "orderSignature", "completionSignature"],
    number: ["credits", "priceInr", "amountPaise"],
  },
  coin_requests: {
    text: ["requesterName", "companyName", "message", "approvalComment", "approvedBy", "deniedBy", "senderTransactionId", "recipientTransactionId"],
    timestamp: ["approvedAt", "deniedAt"],
  },
  cashout_requests: {
    text: ["requesterName", "requesterUserType", "requesterCompanyName", "requesterAssociatedCompanyId", "requestComment", "approvalComment", "denialReason", "approvedBy", "deniedBy", "payoutProvider", "payoutStatus", "payoutReference", "walletId", "refundTransactionId"],
    number: ["creditsRequested", "creditCost", "cashbackPercentage", "minimumCredits", "grossAmountRs", "payoutAmountRs"],
    timestamp: ["approvedAt", "deniedAt"],
  },
  coin_packages: {
    text: ["name", "description", "imageUrl", "imagePath", "status", "createdBy", "updatedBy"],
    number: ["credits", "priceInr", "sortOrder"],
  },
  listing_packages: {
    text: ["name", "description", "imageUrl", "imagePath", "resourceType", "durationUnit", "status", "createdBy", "updatedBy"],
    number: ["durationValue", "costCredits", "sortOrder"],
  },
  promotion_packages: {
    text: ["name", "description", "imageUrl", "imagePath", "resourceType", "durationUnit", "status", "createdBy", "updatedBy"],
    number: ["durationValue", "costCredits", "sortOrder"],
  },
  bot_hero_packages: {
    text: ["name", "description", "imageUrl", "imagePath", "durationUnit", "createdBy", "updatedBy"],
    number: ["durationValue", "credits", "sortOrder"], boolean: ["active"],
  },
} satisfies Record<string, Record<string, string[]>>;

const snake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

describe.skipIf(!connectionString)("commerce core column migration", () => {
  it("rejects incompatible legacy values and reconciles every field without changing other data", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      if ((await client.query("select 1 from information_schema.columns where table_schema='public' and table_name='coin_orders' and column_name='price_inr'")).rowCount) skip();
      const users = await client.query("select id from public.users limit 1");
      expect(users.rowCount).toBe(1);
      const user = users.rows[0].id;
      const migration = await readFile("supabase/migrations/20260101000022_commerce_core_columns.sql", "utf8");
      const insert = async (table: string, data: unknown) => {
        const id = randomUUID();
        const base = { id, tenant_id: "commerce-migration-test", data };
        const row = table === "coin_requests" ? { ...base, requester_professional_id: user, amount: 1 }
          : table === "cashout_requests" ? { ...base, requester_user_id: user }
            : base;
        const columns = Object.keys(row);
        await client.query(`insert into public.${table} (${columns.join(",")}) values (${columns.map((_, i) => `$${i + 1}`).join(",")})`,
          Object.values(row).map((value) => typeof value === "object" ? JSON.stringify(value) : value));
        return id;
      };

      const invalid = [
        ["coin_orders", { priceInr: "1.25" }],
        ["coin_requests", { requesterName: 1 }],
        ["cashout_requests", { approvedAt: "not-a-date" }],
        ["cashout_requests", { deniedAt: "2023-02-04T05:06:07.1234567Z" }],
        ["coin_packages", { credits: [] }],
        ["listing_packages", { costCredits: true }],
        ["promotion_packages", { durationUnit: {} }],
        ["bot_hero_packages", { active: "true" }],
        ["coin_packages", ["not", "an", "object"]],
      ] as const;
      for (const [table, data] of invalid) {
        await client.query("savepoint invalid_legacy");
        await insert(table, data);
        await expect(client.query(migration)).rejects.toThrow(/Unexpected|Expected object/);
        await client.query("rollback to savepoint invalid_legacy");
      }

      const ids: Record<string, string> = {};
      for (const [table, groups] of Object.entries(specs)) {
        const data: Record<string, unknown> = { custom: { nested: [1, null, "keep"] } };
        for (const [kind, fields] of Object.entries(groups)) {
          for (const [index, field] of fields.entries()) {
            data[field] = index === 1 ? null : kind === "number" ? 12.345 : kind === "boolean" ? true
              : kind === "timestamp" ? "2023-02-04T05:06:07.123Z" : `${field}-value`;
          }
        }
        if (table === "cashout_requests") data.walletTransactionId = "legacy-debit";
        ids[table] = await insert(table, data);
        await client.query(`create temporary table before_${table} on commit drop as select id,data,updated_at from public.${table}`);
      }

      const signedBefore = await client.query(
        `select id, json_build_array(id, tenant_id, user_id, data->'userName', data->'userType',
          data->'packageId', data->'packageName', data->'credits', data->'priceInr',
          data->'amountPaise', data->'razorpayOrderId') fields from public.coin_orders order by id`,
      );
      const treasuryBefore = await client.query(
        "select pg_get_functiondef('app.return_debits_to_treasury()'::regprocedure) as body",
      );
      await client.query(migration);
      const signedAfter = await client.query(
        `select id, json_build_array(id, tenant_id, user_id, user_name, user_type,
          package_id, package_name, credits, price_inr, amount_paise, razorpay_order_id) fields
          from public.coin_orders order by id`,
      );
      expect(JSON.stringify(signedAfter.rows) === JSON.stringify(signedBefore.rows)).toBe(true);
      for (const [table, groups] of Object.entries(specs)) {
        const fields = Object.values(groups).flat();
        const retained = await client.query(
          `select count(*)::int n from before_${table} b join public.${table} a using (id)
           where a.updated_at is distinct from b.updated_at or a.data is distinct from b.data - $1::text[]`, [fields],
        );
        expect(retained.rows[0].n, `${table} JSON and timestamp`).toBe(0);
        for (const [kind, names] of Object.entries(groups)) {
          for (const name of names) {
            const column = snake(name);
            const compare = kind === "timestamp"
              ? `(b.data->>$1)::timestamptz is distinct from a.${column}`
              : `coalesce(b.data->$1, 'null'::jsonb) is distinct from coalesce(to_jsonb(a.${column}), 'null'::jsonb)`;
            const mismatch = await client.query(
              `select count(*)::int n from before_${table} b join public.${table} a using (id) where ${compare}`, [name],
            );
            expect(mismatch.rows[0].n, `${table}.${name}`).toBe(0);
          }
        }
      }
      const cashout = await client.query("select data->>'walletTransactionId' as debit from public.cashout_requests where id=$1", [ids.cashout_requests]);
      expect(cashout.rows[0].debit).toBe("legacy-debit");
      const definition = await client.query("select pg_get_functiondef('app.return_debits_to_treasury()'::regprocedure) as body");
      expect(definition.rows[0].body).toBe(treasuryBefore.rows[0].body);

      const newId = randomUUID();
      const writes = [
        { table: "coin_packages", op: "upsert", pk: "id", id: newId,
          row: { id: newId, name: "New package", status: "active", credits: 12.5, price_inr: 19.99, data: { custom: true } } },
        { table: "cashout_requests", op: "upsert", pk: "id", id: ids.cashout_requests,
          row: { id: ids.cashout_requests, payout_amount_rs: 123.45 } },
      ];
      const writeResult = await client.query("select public.apply_writes($1::jsonb) result", [JSON.stringify(writes)]);
      expect(writeResult.rows[0].result).toEqual({ ok: true });
      const written = await client.query(
        `select name, status, credits::text, price_inr::text, data from public.coin_packages where id=$1`, [newId],
      );
      expect(written.rows[0]).toEqual({ name: "New package", status: "active", credits: "12.5", price_inr: "19.99", data: { custom: true } });
      const updated = await client.query(
        "select payout_amount_rs::text amount, data->>'walletTransactionId' debit from public.cashout_requests where id=$1", [ids.cashout_requests],
      );
      expect(updated.rows[0]).toEqual({ amount: "123.45", debit: "legacy-debit" });

      await client.query("savepoint repeat_migration");
      await expect(client.query(migration)).rejects.toThrow();
      await client.query("rollback to savepoint repeat_migration");
      const afterRepeat = await client.query("select data->>'walletTransactionId' as debit from public.cashout_requests where id=$1", [ids.cashout_requests]);
      expect(afterRepeat.rows[0].debit).toBe("legacy-debit");
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 120_000);
});
