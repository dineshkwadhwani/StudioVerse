import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("cohort assignment column migration", () => {
  it("preserves batch values, extra data and update timestamps", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='cohort_assignments' and column_name='member_count'",
      );
      if (applied.rowCount) skip();
      const migration = await readFile("supabase/migrations/20260101000019_cohort_assignment_columns.sql", "utf8");
      const id = randomUUID();
      await client.query("savepoint invalid_json");
      await client.query("insert into public.cohort_assignments (id,data) values ($1,$2::jsonb)",
        [id, JSON.stringify({ memberCount: "2" })]);
      await expect(client.query(migration)).rejects.toThrow("Unexpected cohort assignment JSON value type");
      await client.query("rollback to savepoint invalid_json");

      await client.query("insert into public.cohort_assignments (id,data) values ($1,$2::jsonb)",
        [id, JSON.stringify({
          cohortName: "Team", activityType: "program", activityId: "activity",
          activityTitle: "Program", assignerId: "actor", assignerName: "Name",
          perMemberCredits: 3, memberCount: 2, totalCoinsDeducted: 6, extra: true,
        })]);
      const before = await client.query("select updated_at from public.cohort_assignments where id=$1", [id]);
      await client.query(migration);
      const result = await client.query(
        `select cohort_name,activity_type,activity_id,activity_title,assigner_id,assigner_name,
          per_member_credits,member_count,total_coins_deducted,data,updated_at
         from public.cohort_assignments where id=$1`, [id],
      );
      expect(result.rows[0]).toEqual({
        cohort_name: "Team", activity_type: "program", activity_id: "activity",
        activity_title: "Program", assigner_id: "actor", assigner_name: "Name",
        per_member_credits: 3, member_count: 2, total_coins_deducted: 6,
        data: { extra: true }, updated_at: before.rows[0].updated_at,
      });
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);
});
