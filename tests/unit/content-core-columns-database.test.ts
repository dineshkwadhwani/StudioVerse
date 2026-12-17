import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("content core column migration", () => {
  it("rejects invalid data and preserves existing values and unrelated JSON", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='programs' and column_name='short_description'",
      );
      if (applied.rowCount) skip();
      const migration = await readFile("supabase/migrations/20260101000017_content_core_columns.sql", "utf8");
      await client.query("savepoint invalid_data");
      await client.query(
        "insert into public.programs (id, tenant_id, name, data) values ($1,$2,'test',$3::jsonb)",
        [randomUUID(), "test", JSON.stringify({ shortDescription: 12 })],
      );
      await expect(client.query(migration)).rejects.toThrow("Unexpected JSON value type");
      await client.query("rollback to savepoint invalid_data");

      const id = randomUUID();
      await client.query(
        "insert into public.programs (id, tenant_id, name, data) values ($1,$2,'test',$3::jsonb)",
        [id, "test", JSON.stringify({ shortDescription: "Short", videoUrl: null, custom: { keep: true } })],
      );
      for (const table of ["programs", "events", "assessments"]) {
        await client.query(`create temporary table before_${table} on commit drop as select id, data, updated_at from public.${table}`);
      }
      await client.query(migration);
      const row = await client.query(
        "select short_description, video_url, data from public.programs where id=$1", [id],
      );
      expect(row.rows[0]).toEqual({
        short_description: "Short",
        video_url: null,
        data: { custom: { keep: true } },
      });

      for (const [table, fields] of Object.entries({
        programs: { language: "language", shortDescription: "short_description", longDescription: "long_description", details: "details", videoUrl: "video_url" },
        events: { language: "language", shortDescription: "short_description", longDescription: "long_description", details: "details", videoUrl: "video_url" },
        assessments: { language: "language", shortDescription: "short_description", longDescription: "long_description", assessmentContext: "assessment_context", assessmentBenefit: "assessment_benefit", analysisPrompt: "analysis_prompt", questionGenerationPrompt: "question_generation_prompt" },
      })) {
        const timestamps = await client.query(
          `select count(*)::int as n from before_${table} b join public.${table} a using (id)
           where b.updated_at is distinct from a.updated_at`,
        );
        expect(timestamps.rows[0].n, `${table} timestamps`).toBe(0);
        for (const [key, column] of Object.entries(fields)) {
          const result = await client.query(
            `select count(*)::int as n from before_${table} b join public.${table} a using (id)
             where b.data->>$1 is distinct from a.${column}`,
            [key],
          );
          expect(result.rows[0].n, `${table}.${key}`).toBe(0);
        }
      }
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);
});
