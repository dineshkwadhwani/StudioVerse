import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
describe.skipIf(!connectionString)("creator catalog read isolation", () => {
  const db = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  const suffix = randomUUID();
  const a = `catalog-a-${suffix}`, b = `catalog-b-${suffix}`;
  const professional = randomUUID(), company = randomUUID(), individual = randomUUID();
  const outsider = randomUUID(), admin = randomUUID();
  const email = (user: string) => `${user}@example.invalid`;
  let connected = false;
  async function actor(user: string, tenant = a) {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    await db.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-studio-id": tenant })]);
  }
  async function count(table: string, id: string) {
    return (await db.query(`select id from public.${table} where id=$1`, [id])).rowCount;
  }
  beforeAll(async () => {
    await db.connect(); connected = true;
    await db.query("begin");
    await db.query("set local statement_timeout='15s'");
    await db.query(await readFile("supabase/migrations/20260101000015_creator_catalog_read_isolation.sql", "utf8"));
    for (const tenant of [a, b]) await db.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
    for (const user of [professional, company, individual, outsider, admin]) {
      await db.query("insert into auth.users (id,email) values ($1,$2)", [user, email(user)]);
    }
    for (const [user, tenant, role] of [[professional, a, "professional"], [company, a, "company"],
      [individual, a, "individual"], [outsider, b, "individual"], [admin, "platform", "superadmin"]]) {
      await db.query("insert into public.users (id,email,tenant_id,user_type) values ($1,$2,$3,$4)", [user, email(user), tenant, role]);
    }
    await db.query("update public.tenant_memberships set associated_company_id=$1 where user_id=$2 and tenant_id=$3", [company, professional, a]);
    await db.query("insert into public.tenant_memberships (user_id,tenant_id,user_type) values ($1,$2,'individual')", [individual, b]);
  }, 60_000);
  afterAll(async () => { if (connected) { await db.query("rollback"); await db.end(); } });

  it("isolates drafts and private items while preserving public, associated and assigned access", async () => {
    for (const [table, kind] of [["programs", "program"], ["events", "event"]]) {
      const item = (name: string) => `${kind}-${name}-${suffix}`;
      await db.query(
        `insert into public.${table} (id,tenant_id,tenant_ids,name,status,visibility,catalog_visibility,owner_entity_id,created_by)
         values ($1,$7,'{}','public','published','public','tenant_wide',$8,$8),
                ($2,$7,'{}','private','published','private','professional_only',$8,$8),
                ($3,$7,'{}','company','published','private','professional_only',$9,$9),
                ($4,$7,'{}','draft','draft','public','tenant_wide',$8,$8),
                ($5,$7,'{}','assigned','published','private','professional_only',$8,$8),
                ($6,$10,array[$7],'shared','published','private','professional_only',$8,$8)`,
        [item("public"), item("private"), item("company"), item("draft"), item("assigned"), item("shared"), a, professional, company, b],
      );
      await db.query(
        "insert into public.assignments (id,tenant_id,assigner_id,assignee_id,activity_type,activity_id) values ($1,$2,$3,$4,$5,$6)",
        [`assigned-${kind}-${suffix}`, a, professional, individual, kind, item("assigned")],
      );
      await db.query(
        `insert into public.${table} (id,tenant_id,name,status,visibility,catalog_visibility,owner_entity_id)
         values ($1,$4,'company-only','published','public','company_only',$5),
                ($2,$4,'unknown','published','public','unknown',$5),
                ($3,$4,'default','published','public',null,$5)`,
        [item("company-only"), item("unknown"), item("default"), a, professional],
      );
      await db.query("set local role anon");
      expect(await count(table, item("public"))).toBe(1);
      expect(await count(table, item("default"))).toBe(1);
      for (const name of ["private", "company", "draft", "assigned", "shared", "company-only", "unknown"])
        expect(await count(table, item(name))).toBe(0);
      await actor(professional);
      for (const name of ["private", "company", "draft", "shared", "company-only"])
        expect(await count(table, item(name))).toBe(1);
      await actor(company);
      expect(await count(table, item("private"))).toBe(1);
      await actor(individual);
      expect(await count(table, item("private"))).toBe(0);
      expect(await count(table, item("company-only"))).toBe(0);
      expect(await count(table, item("assigned"))).toBe(1);
      await actor(individual, b);
      expect(await count(table, item("assigned"))).toBe(0);
      await actor(outsider, b);
      expect(await count(table, item("shared"))).toBe(0);
      await actor(admin);
      expect(await count(table, item("private"))).toBe(1);
      await db.query("reset role");
    }
  }, 60_000);
});
