import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
describe.skipIf(!connectionString)("atomic superadmin membership updates", () => {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  const admin = randomUUID();
  const secondAdmin = randomUUID();
  const target = randomUUID();
  const company = randomUUID();
  const original = `admin-original-${randomUUID()}`;
  const studio = `admin-studio-${randomUUID()}`;
  let connected = false;
  const sql = "select public.admin_update_user_membership($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)";

  async function versions() {
    const result = await client.query<{ user_version: string; member_version: string }>(
      `select u.updated_at::text as user_version, m.updated_at::text as member_version
       from public.users u join public.tenant_memberships m on m.user_id=u.id
       where u.id=$1 and m.tenant_id=$2`, [target, studio],
    );
    return result.rows[0];
  }
  async function save(overrides: Record<number, unknown> = {}) {
    const version = await versions();
    const args: unknown[] = [admin, target, studio, "professional", "active", "Updated Name", "+911234567890",
      "Training Company", company, null, version.user_version, version.member_version];
    for (const [index, value] of Object.entries(overrides)) args[Number(index)] = value;
    return client.query(sql, args);
  }

  beforeAll(async () => {
    await client.connect();
    connected = true;
    await client.query("begin");
    await client.query("set local statement_timeout = '15s'");
    const installed = await client.query<{ found: boolean }>(
      "select to_regprocedure('public.admin_update_user_membership(uuid,uuid,text,text,text,text,text,text,uuid,uuid,timestamptz,timestamptz)') is not null as found",
    );
    if (!installed.rows[0].found) {
      await client.query(await readFile("supabase/migrations/20260101000013_admin_membership_updates.sql", "utf8"));
    }
    await client.query("insert into public.tenants (id,name) values ($1,$1),($2,$2)", [original, studio]);
    for (const id of [admin, secondAdmin, target, company]) {
      await client.query("insert into auth.users (id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    }
    await client.query("insert into public.users (id,tenant_id,email,user_type,full_name) values ($1,'platform',$2,'superadmin','Admin')", [admin, `${admin}@example.invalid`]);
    await client.query("insert into public.users (id,tenant_id,email,user_type,full_name) values ($1,'platform',$2,'superadmin','Second Admin')", [secondAdmin, `${secondAdmin}@example.invalid`]);
    await client.query("insert into public.users (id,tenant_id,email,user_type,full_name,status) values ($1,$2,$3,'individual','Original','inactive')", [target, original, `${target}@example.invalid`]);
    await client.query("insert into public.users (id,tenant_id,email,user_type,full_name,company_name) values ($1,$2,$3,'company','Company','Training Company')", [company, studio, `${company}@example.invalid`]);
    await client.query("insert into public.tenant_memberships (user_id,tenant_id,user_type,status) values ($1,$2,'individual','active')", [target, studio]);
  }, 30_000);
  beforeEach(async () => { await client.query("savepoint admin_update_test"); });
  afterEach(async () => { await client.query("rollback to savepoint admin_update_test"); });
  afterAll(async () => {
    if (connected) {
      await client.query("rollback");
      await client.end();
    }
  });

  it("updates only the selected membership and shared name/phone", async () => {
    await save();
    const rows = await client.query(
      "select tenant_id,user_type,status,associated_company_id from public.tenant_memberships where user_id=$1 order by tenant_id", [target],
    );
    expect(rows.rows.find((row) => row.tenant_id === original)).toMatchObject({
      user_type: "individual", status: "inactive", associated_company_id: null,
    });
    expect(rows.rows.find((row) => row.tenant_id === studio)).toMatchObject({
      user_type: "professional", status: "active", associated_company_id: company,
    });
    const user = await client.query("select tenant_id,user_type,status,full_name,phone_e164,email from public.users where id=$1", [target]);
    expect(user.rows[0]).toMatchObject({
      tenant_id: original, user_type: "individual", status: "inactive", full_name: "Updated Name",
      phone_e164: "+911234567890", email: `${target}@example.invalid`,
    });
  });

  it("leaves all shared profile fields and their version unchanged when editing only a membership", async () => {
    await client.query("update public.users set full_name='  Legacy Name  ',phone_e164='legacy-format' where id=$1", [target]);
    const before = await client.query("select full_name,phone_e164,updated_at::text as version from public.users where id=$1", [target]);
    await save({ 5: null, 6: null });
    const after = await client.query("select full_name,phone_e164,updated_at::text as version from public.users where id=$1", [target]);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("rejects stale updates without changing the shared profile", async () => {
    await expect(save({ 11: "2000-01-01T00:00:00Z" })).rejects.toMatchObject({ code: "40001" });
    await client.query("rollback to savepoint admin_update_test");
    const user = await client.query("select full_name from public.users where id=$1", [target]);
    expect(user.rows[0].full_name).toBe("Original");
  });

  it("rejects invalid cross-studio associations and unauthorized actors", async () => {
    await expect(save({ 8: admin })).rejects.toMatchObject({ code: "22023" });
    await client.query("rollback to savepoint admin_update_test");
    await expect(save({ 0: target })).rejects.toMatchObject({ code: "42501" });
  });

  it("rejects studio-to-superadmin conversion", async () => {
    await expect(save({ 2: "platform", 3: "superadmin", 8: null, 11: null }))
      .rejects.toMatchObject({ code: "22023" });
  });

  it("blocks role or status changes that orphan a studio association", async () => {
    await client.query("update public.tenant_memberships set associated_company_id=$1 where user_id=$2 and tenant_id=$3", [company, target, studio]);
    const row = await client.query(
      "select u.updated_at::text as uv,m.updated_at::text as mv from public.users u join public.tenant_memberships m on m.user_id=u.id where u.id=$1 and m.tenant_id=$2", [company, studio],
    );
    await expect(client.query(sql, [admin, company, studio, "individual", "active", "Company", "", "", null, null, row.rows[0].uv, row.rows[0].mv]))
      .rejects.toMatchObject({ code: "23503" });
  });

  it("updates a global superadmin without creating a studio membership", async () => {
    const row = await client.query("select updated_at::text as version from public.users where id=$1", [secondAdmin]);
    await client.query(sql, [admin, secondAdmin, "platform", "superadmin", "inactive", "Updated Admin", "", "", null, null, row.rows[0].version, null]);
    const updated = await client.query("select user_type,tenant_id,status,full_name from public.users where id=$1", [secondAdmin]);
    expect(updated.rows[0]).toEqual({ user_type: "superadmin", tenant_id: "platform", status: "inactive", full_name: "Updated Admin" });
    const memberships = await client.query("select user_id from public.tenant_memberships where user_id=$1", [secondAdmin]);
    expect(memberships.rows).toHaveLength(0);
  });

  it("prevents a superadmin from deactivating itself", async () => {
    const row = await client.query("select updated_at::text as version from public.users where id=$1", [admin]);
    await expect(client.query(sql, [admin, admin, "platform", "superadmin", "inactive", "Admin", "", "", null, null, row.rows[0].version, null]))
      .rejects.toMatchObject({ code: "42501" });
  });

  it("is inaccessible to authenticated clients", async () => {
    const result = await client.query(
      "select has_function_privilege('authenticated','public.admin_update_user_membership(uuid,uuid,text,text,text,text,text,text,uuid,uuid,timestamptz,timestamptz)','execute') as allowed",
    );
    expect(result.rows[0].allowed).toBe(false);
  });
});
