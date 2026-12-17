import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("activity auxiliary column migration", () => {
  it("preserves typed fields and nested snapshots and rejects invalid values", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '60s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='lead_unlocks' and column_name='fee_coins'",
      );
      if (applied.rowCount) skip();
      const migration = await readFile("supabase/migrations/20260101000023_activity_auxiliary_columns.sql", "utf8");
      const id = randomUUID();
      await client.query("savepoint invalid_json");
      await client.query("insert into public.lead_unlocks (id,tenant_id,data) values ($1,$2,$3::jsonb)",
        [id, "test-tenant", JSON.stringify({ feeCoins: "not a number" })]);
      await expect(client.query(migration)).rejects.toThrow("Unexpected JSON value type in lead_unlocks.feeCoins");
      await client.query("rollback to savepoint invalid_json");
      await client.query("insert into public.lead_unlocks (id,tenant_id,data) values ($1,$2,$3::jsonb)",
        [id, "test-tenant", JSON.stringify({ unlockerUserId: "actor", feeCoins: 2.5, extra: true })]);
      await client.query("insert into public.assessments (id,tenant_id,name,data) values ($1,$2,$3,$4::jsonb)",
        [id, "test-tenant", "test", JSON.stringify({
          promotionChargeTxId: "charge", promotionStartsAt: "2026-01-02T03:04:05.000Z",
          promotionCharge: { creditsDeducted: 2, packageId: "package" }, untouched: "value",
        })]);
      const before = await client.query("select updated_at from public.assessments where id=$1", [id]);
      await client.query(migration);
      const lead = await client.query(
        "select unlocker_user_id,fee_coins::text,data from public.lead_unlocks where id=$1", [id],
      );
      expect(lead.rows[0]).toEqual({ unlocker_user_id: "actor", fee_coins: "2.5", data: { extra: true } });
      const assessment = await client.query(
        "select promotion_charge_tx_id,promotion_starts_at,data,updated_at from public.assessments where id=$1", [id],
      );
      expect(assessment.rows[0]).toEqual({
        promotion_charge_tx_id: "charge",
        promotion_starts_at: new Date("2026-01-02T03:04:05.000Z"),
        data: { promotionCharge: { creditsDeducted: 2, packageId: "package" }, untouched: "value" },
        updated_at: before.rows[0].updated_at,
      });
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 120_000);
});
