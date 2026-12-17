import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("typed cohort membership save", () => {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  const company = randomUUID();
  const professional = randomUUID();
  const member = randomUUID();
  const outsider = randomUUID();
  const tenant = `cohort-test-${randomUUID()}`;
  const original = `cohort-original-${randomUUID()}`;
  const existingInvitation = randomUUID();
  const newInvitation = randomUUID();
  const claimed = randomUUID();
  const invalidClaim = randomUUID();
  const noCoachInvite = randomUUID();
  const noCoachUser = randomUUID();
  let cohortId = "";
  let connected = false;
  const sql = "select public.save_cohort_with_memberships($1,$2,$3,$4,$5,$6,$7::jsonb) as result";

  beforeAll(async () => {
    await client.connect();
    connected = true;
    await client.query("begin");
    await client.query("set local statement_timeout = '15s'");
    const installed = await client.query<{ found: boolean }>(
      "select to_regprocedure('public.save_cohort_with_memberships(uuid,text,text,text,uuid,text[],jsonb)') is not null as found",
    );
    if (!installed.rows[0].found) {
      await client.query(await readFile("supabase/migrations/20260101000010_cohort_membership_save.sql", "utf8"));
    }
    const typed = await client.query("select 1 from information_schema.columns where table_schema='public' and table_name='cohorts' and column_name='member_count'");
    if (!typed.rowCount) {
      await client.query(await readFile("supabase/migrations/20260101000016_cohort_optional_professional.sql", "utf8"));
      const migration = await readFile("supabase/migrations/20260101000018_cohort_core_columns.sql", "utf8");
      await client.query("savepoint invalid_json");
      await client.query("insert into public.cohorts (id,tenant_id,data) values ($1,$2,$3::jsonb)",
        [randomUUID(), tenant, JSON.stringify({ name: 7 })]);
      await expect(client.query(migration)).rejects.toThrow("Unexpected cohort JSON value type");
      await client.query("rollback to savepoint invalid_json");
      await client.query("create temporary table cohort_before on commit drop as select id,data,updated_at from public.cohorts");
      await client.query("create temporary table member_before on commit drop as select id,data,updated_at from public.cohort_members");
      await client.query(migration);
      const cohorts = await client.query(`select count(*)::int as n from cohort_before b join public.cohorts a using(id)
        where b.data->>'name' is distinct from a.name or b.data->>'status' is distinct from a.status
           or (b.data->>'companyId')::uuid is distinct from a.company_id
           or (b.data->>'professionalId')::uuid is distinct from a.professional_id
           or (b.data->>'memberCount')::integer is distinct from a.member_count
           or (b.data->>'createdByUserId')::uuid is distinct from a.created_by_user_id
           or b.data->>'createdByRole' is distinct from a.created_by_role
           or b.updated_at is distinct from a.updated_at`);
      expect(cohorts.rows[0].n).toBe(0);
      const members = await client.query(`select count(*)::int as n from member_before b join public.cohort_members a using(id)
        where b.data->>'individualUserId' is distinct from a.individual_user_id
           or (b.data->>'addedAt')::timestamptz is distinct from a.added_at
           or b.updated_at is distinct from a.updated_at`);
      expect(members.rows[0].n).toBe(0);
    }
    await client.query("insert into public.tenants (id,name) values ($1,$1),($2,$2)", [tenant, original]);
    for (const id of [company, professional, member, outsider]) {
      await client.query("insert into auth.users (id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    }
    await client.query("insert into auth.users (id,email) values ($1,$2)", [claimed, `${newInvitation}@example.invalid`]);
    await client.query("insert into auth.users (id,email) values ($1,$2)", [invalidClaim, `${existingInvitation}@example.invalid`]);
    await client.query("insert into auth.users (id,email) values ($1,$2)", [noCoachUser, `${noCoachInvite}@example.invalid`]);
    for (const [id, role, owner] of [
      [company, "company", tenant], [professional, "professional", tenant],
      [member, "individual", original], [outsider, "individual", original],
    ]) {
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name) values ($1,$2,$3,$4,'Test')",
        [id, owner, `${id}@example.invalid`, role],
      );
    }
    await client.query(
      "insert into public.users (id,tenant_id,email,user_type,status,full_name) values ($1,$2,$3,'professional','inactive','Shared Profile')",
      [claimed, original, `${newInvitation}@example.invalid`],
    );
    await client.query(
      "update public.tenant_memberships set associated_company_id=$1 where user_id=$2 and tenant_id=$3",
      [company, professional, tenant],
    );
    await client.query(
      "insert into public.tenant_memberships (user_id,tenant_id,user_type) values ($1,$2,'individual')",
      [member, tenant],
    );
    await client.query(
      "insert into public.invitations (id,tenant_id,email,user_type,status,associated_company_id,created_by_user_id,created_by_role) values ($1,$2,$3,'individual','pending',$4,$4,'company')",
      [existingInvitation, tenant, `${existingInvitation}@example.invalid`, company],
    );
  }, 30_000);

  afterAll(async () => {
    if (connected) {
      await client.query("rollback");
      await client.end();
    }
  });

  it("atomically saves secondary members alongside pending and new invitations", async () => {
    const newInvites = [{
      id: newInvitation, firstName: "New", lastName: "Member",
      email: `${newInvitation}@example.invalid`, phoneE164: "+919876543210",
    }];
    const saved = await client.query(sql, [company, tenant, null, "Team", professional,
      [member, existingInvitation, newInvitation], JSON.stringify(newInvites)]);
    cohortId = saved.rows[0].result.cohortId as string;
    const membership = await client.query(
      "select associated_company_id, associated_professional_id from public.tenant_memberships where user_id=$1 and tenant_id=$2",
      [member, tenant],
    );
    expect(membership.rows[0]).toEqual({ associated_company_id: company, associated_professional_id: professional });
    const shared = await client.query("select tenant_id,associated_company_id,associated_professional_id from public.users where id=$1", [member]);
    expect(shared.rows[0]).toEqual({ tenant_id: original, associated_company_id: null, associated_professional_id: null });
    const invitations = await client.query(
      "select id,status,associated_company_id,associated_professional_id from public.invitations where id=any($1::text[]) order by id",
      [[existingInvitation, newInvitation]],
    );
    expect(invitations.rows).toHaveLength(2);
    for (const invite of invitations.rows) expect(invite).toMatchObject({
      status: "pending", associated_company_id: company, associated_professional_id: professional,
    });
    const cohortMembers = await client.query("select individual_user_id as id from public.cohort_members where cohort_id=$1", [cohortId]);
    expect(cohortMembers.rows.map((row) => row.id).sort()).toEqual([member, existingInvitation, newInvitation].sort());
  });

  it("atomically links a claimed invitation and deduplicates an existing cohort member", async () => {
    await client.query(
      "insert into public.cohort_members (cohort_id,tenant_id,company_id,professional_id,individual_user_id) values ($1,$2,$3,$4,$5::text)",
      [cohortId, tenant, company, professional, claimed],
    );
    await client.query("select public.claim_tenant_invitation($1,$2,$3)", [claimed, `${newInvitation}@example.invalid`, tenant]);
    const members = await client.query("select individual_user_id as id from public.cohort_members where cohort_id=$1", [cohortId]);
    expect(members.rows.map((row) => row.id).sort()).toEqual([member, existingInvitation, claimed].sort());
    const cohort = await client.query("select member_count as count from public.cohorts where id=$1", [cohortId]);
    expect(cohort.rows[0].count).toBe(3);
    const membership = await client.query(
      "select associated_company_id,associated_professional_id from public.tenant_memberships where user_id=$1 and tenant_id=$2",
      [claimed, tenant],
    );
    expect(membership.rows[0]).toEqual({ associated_company_id: company, associated_professional_id: professional });
    const shared = await client.query("select tenant_id,user_type,status,full_name from public.users where id=$1", [claimed]);
    expect(shared.rows[0]).toEqual({ tenant_id: original, user_type: "professional", status: "inactive", full_name: "Shared Profile" });
    const links = await client.query("select 1 from public.cohort_invitation_links where invitation_id=$1", [newInvitation]);
    expect(links.rows).toHaveLength(0);
  });

  it("rolls back invitation and cohort changes when a member is outside the studio", async () => {
    const inviteId = randomUUID();
    await client.query("savepoint invalid_member");
    await expect(client.query(sql, [company, tenant, null, "Denied", professional, [inviteId, outsider],
      JSON.stringify([{ id: inviteId, firstName: "New", lastName: "Person", email: `${inviteId}@example.invalid`, phoneE164: "+919876543210" }])]))
      .rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint invalid_member");
    const row = await client.query("select id from public.invitations where id=$1", [inviteId]);
    expect(row.rows).toHaveLength(0);
  });

  it("rolls back a claim if its protected cohort scope was changed", async () => {
    await client.query("savepoint mismatched_cohort");
    await client.query(
      "update public.cohort_members set company_id=$1 where cohort_id=$2 and individual_user_id=$3",
      [outsider, cohortId, existingInvitation],
    );
    await expect(client.query("select public.claim_tenant_invitation($1,$2,$3)",
      [invalidClaim, `${existingInvitation}@example.invalid`, tenant])).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint mismatched_cohort");
    const invite = await client.query("select status from public.invitations where id=$1", [existingInvitation]);
    expect(invite.rows[0].status).toBe("pending");
    const profile = await client.query("select id from public.users where id=$1", [invalidClaim]);
    expect(profile.rows).toHaveLength(0);
  });

  it("links a claimed invitation in an unassigned cohort without changing existing associations", async () => {
    const saved = await client.query(sql, [company, tenant, null, "Unassigned", null, [member, noCoachInvite],
      JSON.stringify([{ id: noCoachInvite, firstName: "No", lastName: "Coach", email: `${noCoachInvite}@example.invalid`, phoneE164: "+919876543210" }])]);
    const id = saved.rows[0].result.cohortId as string;
    const savedCohort = await client.query("select status as status from public.cohorts where id=$1", [id]);
    expect(savedCohort.rows[0].status).toBe("active");
    // Exercise the claim path that deduplicates an already-present member.
    await client.query(
      "insert into public.cohort_members (cohort_id,tenant_id,company_id,individual_user_id) values ($1,$2,$3,$4::text)",
      [id, tenant, company, noCoachUser],
    );
    await client.query("select public.claim_tenant_invitation($1,$2,$3)", [noCoachUser, `${noCoachInvite}@example.invalid`, tenant]);
    const rows = await client.query("select individual_user_id as id from public.cohort_members where cohort_id=$1", [id]);
    expect(rows.rows.map((row) => row.id).sort()).toEqual([member, noCoachUser].sort());
    const membership = await client.query("select associated_company_id,associated_professional_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [noCoachUser, tenant]);
    expect(membership.rows[0]).toEqual({ associated_company_id: company, associated_professional_id: null });
    const existing = await client.query("select associated_professional_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [member, tenant]);
    expect(existing.rows[0].associated_professional_id).toBe(professional);
    const cohort = await client.query("select status as status from public.cohorts where id=$1", [id]);
    expect(cohort.rows[0].status).toBe("active");
  });

  it("is service-only and denies an actor without the required studio role", async () => {
    const grant = await client.query(
      "select has_function_privilege('authenticated', 'public.save_cohort_with_memberships(uuid,text,text,text,uuid,text[],jsonb)', 'execute') as allowed",
    );
    expect(grant.rows[0].allowed).toBe(false);
    const linksGrant = await client.query("select has_table_privilege('authenticated','public.cohort_invitation_links','insert') as allowed");
    expect(linksGrant.rows[0].allowed).toBe(false);
    await client.query("savepoint invalid_actor");
    await expect(client.query(sql, [outsider, tenant, null, "Denied", professional, [member, existingInvitation], "[]"]))
      .rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint invalid_actor");
  });
});
