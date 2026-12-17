import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
const fields = [
  ["addressLine1", "address_line1"],
  ["addressLine2", "address_line2"],
  ["city", "city"],
  ["state", "state"],
  ["country", "country"],
  ["postalCode", "postal_code"],
  ["bio", "bio"],
  ["currentRole", "current_role"],
  ["highestDegreeHeld", "highest_degree_held"],
  ["fieldOfStudy", "field_of_study"],
  ["yearsOfExperience", "years_of_experience"],
  ["linkedinUrl", "linkedin_url"],
  ["instagramHandle", "instagram_handle"],
  ["youtubeChannel", "youtube_channel"],
  ["websiteUrl", "website_url"],
  ["professionalHeadline", "professional_headline"],
] as const;

describe.skipIf(!connectionString)("user profile column migration", () => {
  it("reconciles all source rows, preserves fallback data, and rejects invalid types", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='users' and column_name='address_line1'",
      );
      if (applied.rowCount) skip();
      const migration = await readFile("supabase/migrations/20260101000024_user_profile_columns.sql", "utf8");
      const tenant = `profile-columns-${randomUUID()}`;
      const profile = randomUUID();
      const fallback = randomUUID();
      const outsider = randomUUID();
      const keys = fields.map(([key]) => key);
      const values = Object.fromEntries(fields.map(([key], index) => [key, `value ${index}`]));
      values.yearsOfExperience = "02.50";
      values.postalCode = "000123";
      values.bio = "";
      await client.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
      for (const id of [profile, fallback, outsider]) {
        await client.query("insert into auth.users (id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
      }
      await client.query(
        `insert into public.users (id,tenant_id,email,user_type,full_name,data) values
          ($1,$2,$3,'individual','Profile',$4::jsonb),
          ($5,$2,$6,'individual','Fallback',$7::jsonb),
          ($8,$2,$9,'superadmin','Outsider','{}')`,
        [
          profile, tenant, `${profile}@example.invalid`,
          JSON.stringify({ ...values, address: "legacy address", role: "individual", skills: ["one"], extra: { yes: true } }),
          fallback, `${fallback}@example.invalid`,
          JSON.stringify({ addressLine1: null, city: null, address: "fallback address", phone: "legacy phone" }),
          outsider, `${outsider}@example.invalid`,
        ],
      );

      for (const invalid of [42, true, [], {}]) {
        await client.query("savepoint invalid_profile");
        await client.query("update public.users set data=data || jsonb_build_object('bio',$1::jsonb) where id=$2", [
          JSON.stringify(invalid), profile,
        ]);
        await expect(client.query(migration)).rejects.toThrow("Unexpected user profile JSON value type");
        await client.query("rollback to savepoint invalid_profile");
      }

      await client.query("create temporary table before_profile_columns on commit drop as select id,data,created_at,updated_at from public.users");
      await client.query(migration);
      const mismatches = fields.map(([key, column]) =>
        `(b.data->>'${key}') is distinct from u."${column}"`,
      ).join(" or ");
      const reconciliation = await client.query(
        `select count(*)::int as n from before_profile_columns b join public.users u using(id)
         where ${mismatches}
           or u.data is distinct from (b.data - $1::text[])
           or u.created_at is distinct from b.created_at
           or u.updated_at is distinct from b.updated_at`,
        [keys],
      );
      expect(reconciliation.rows[0].n).toBe(0);

      const migrated = await client.query(
        "select address_line1,postal_code,bio,years_of_experience,data from public.users where id=$1", [profile],
      );
      expect(migrated.rows[0]).toEqual({
        address_line1: "value 0", postal_code: "000123", bio: "", years_of_experience: "02.50",
        data: { address: "legacy address", role: "individual", skills: ["one"], extra: { yes: true } },
      });
      const legacy = await client.query(
        "select address_line1,city,data->>'address' as legacy_address,data->>'phone' as legacy_phone from public.users where id=$1",
        [fallback],
      );
      expect(legacy.rows[0]).toEqual({
        address_line1: null, city: null, legacy_address: "fallback address", legacy_phone: "legacy phone",
      });
      expect(legacy.rows[0].address_line1 ?? legacy.rows[0].legacy_address).toBe("fallback address");

      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [profile]);
      const updated = await client.query("update public.users set bio=$1 where id=$2 returning bio", ["changed", profile]);
      expect(updated.rows).toEqual([{ bio: "changed" }]);
      const inaccessible = await client.query("select id from public.users where id=$1", [outsider]);
      expect(inaccessible.rows).toEqual([]);
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);
});
