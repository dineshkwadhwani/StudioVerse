import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
describe.skipIf(!connectionString)("tenant-owned RLS migration", () => {
  const db = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  const suffix = randomUUID();
  const tenants = [`rls-a-${suffix}`, `rls-b-${suffix}`, `rls-c-${suffix}`];
  const company = randomUUID(), professional = randomUUID(), individual = randomUUID();
  const other = randomUUID(), admin = randomUUID(), unregistered = randomUUID();
  const ids = { wallet: `${tenants[0]}::${professional}`, otherWallet: `${tenants[1]}::${other}`,
    assessment: `assessment-${suffix}`, shared: `shared-${suffix}`,
    assignment: `assignment-${suffix}`, hidden: `hidden-${suffix}`, attempt: `attempt-${suffix}`, report: `report-${suffix}`,
    invitation: `invite-${suffix}` };
  let connected = false;
  const email = (id: string) => `${id}@example.invalid`;
  async function actor(id: string, tenant = tenants[0]) {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
    await db.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-studio-id": tenant })]);
  }
  async function denied(sql: string, values: unknown[] = [], code = "42501") {
    await db.query("savepoint denied");
    try {
      await expect(db.query(sql, values)).rejects.toMatchObject({ code });
    } finally { await db.query("rollback to savepoint denied"); }
  }
  async function count(sql: string, values: unknown[] = []) {
    return (await db.query(sql, values)).rowCount;
  }
  beforeAll(async () => {
    await db.connect(); connected = true;
    await db.query("begin");
    await db.query("set local statement_timeout = '15s'");
    const existing = await db.query("select to_regclass('public.tenant_memberships') is not null as applied");
    expect(existing.rows[0].applied).toBe(true);
    await db.query(await readFile("supabase/migrations/20260101000011_tenant_owned_rls.sql", "utf8"));
    await db.query(await readFile("supabase/migrations/20260101000012_apply_writes_update.sql", "utf8"));
    for (const tenant of tenants) await db.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
    for (const id of [company, professional, individual, other, admin, unregistered])
      await db.query("insert into auth.users (id,email) values ($1,$2)", [id, email(id)]);
    for (const [id, role, tenant] of [[company, "company", tenants[0]], [professional, "professional", tenants[0]],
      [individual, "individual", tenants[0]], [other, "individual", tenants[1]], [admin, "superadmin", "platform"]]) {
      await db.query("insert into public.users (id,email,tenant_id,user_type) values ($1,$2,$3,$4)", [id, email(id), tenant, role]);
    }
    await db.query("update public.tenant_memberships set associated_company_id=$1 where user_id=$2 and tenant_id=$3", [company, professional, tenants[0]]);
    await db.query("insert into public.tenant_memberships (user_id,tenant_id,user_type) values ($1,$2,'individual')", [individual, tenants[1]]);
    await db.query("insert into public.tenant_memberships (user_id,tenant_id,user_type) values ($1,$2,'individual'),($3,$4,'individual')", [professional, tenants[1], other, tenants[2]]);
    await db.query("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3),($4,$5,$6)", [ids.wallet, tenants[0], professional, ids.otherWallet, tenants[1], other]);
    await db.query("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3)", [`${tenants[1]}::${professional}`, tenants[1], professional]);
    await db.query("insert into public.coin_orders (id,tenant_id,user_id,status) values ($1,$2,$3,'pending')", [`order-${suffix}`, tenants[0], professional]);
    await db.query("insert into public.coin_requests (id,tenant_id,requester_professional_id,company_id,amount) values ($1,$2,$3,$4,1)", [`request-${suffix}`, tenants[0], professional, company]);
    await db.query("insert into public.cashout_requests (id,tenant_id,requester_user_id) values ($1,$2,$3)", [`cashout-${suffix}`, tenants[0], professional]);
    await db.query("insert into public.bot_hero_requests (id,tenant_id,professional_id,status) values ($1,$2,$3,'pending'),($4,$2,$5,'pending'),($6,$2,$5,'approved')", [`bot-own-${suffix}`, tenants[0], professional, `bot-other-${suffix}`, individual, `bot-public-${suffix}`]);
    await db.query("insert into public.cohorts (id,tenant_id) values ($1,$2),($3,$4)", [`cohort-a-${suffix}`, tenants[0], `cohort-b-${suffix}`, tenants[1]]);
    await db.query("insert into public.cohort_members (id,cohort_id,tenant_id) values ($1,$2,null),($3,$2,$4),($5,$6,$4)", [`member-a-${suffix}`, `cohort-a-${suffix}`, `member-bad-${suffix}`, tenants[1], `member-b-${suffix}`, `cohort-b-${suffix}`]);
    await db.query("insert into public.cohort_assignments (id,cohort_id,tenant_id) values ($1,$2,null),($3,$4,$5)", [`cohort-assignment-a-${suffix}`, `cohort-a-${suffix}`, `cohort-assignment-b-${suffix}`, `cohort-b-${suffix}`, tenants[1]]);
    await db.query("insert into public.development_plans (id,tenant_id,subject_user_id,creator_user_id,creator_role,editor_user_ids) values ($1,$2,$3,$4,'professional',array[$5]::uuid[])", [`${tenants[0]}__${individual}`, tenants[0], individual, professional, company]);
    await db.query("insert into public.assessments (id,tenant_id,tenant_ids,name) values ($1,$2,'{}','private'),($3,$4,array[$2],'shared')", [ids.assessment, tenants[0], ids.shared, tenants[1]]);
    for (const [i, tenant] of tenants.slice(0, 2).entries()) {
      const walletId = `${tenant}::${professional}`;
      await db.query("insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,coins) values ($1,$2,$3,$4,'credit',1)", [`ctx-tx-${i}-${suffix}`, walletId, tenant, professional]);
      await db.query("insert into public.assessment_attempts (id,tenant_id,assessment_id,user_id) values ($1,$2,$3,$4)", [`ctx-attempt-${i}-${suffix}`, tenant, ids.shared, professional]);
      await db.query("insert into public.assessment_reports (id,tenant_id,assessment_id,attempt_id,user_id) values ($1,$2,$3,$4,$5)", [`ctx-report-${i}-${suffix}`, tenant, ids.shared, `ctx-attempt-${i}-${suffix}`, professional]);
      await db.query("insert into public.assignments (id,tenant_id,assigner_id,assignee_id) values ($1,$2,$3,$3)", [`ctx-assignment-${i}-${suffix}`, tenant, professional]);
    }
    await db.query("insert into public.assignments (id,tenant_id,assigner_id,assignee_id,assignee_email,activity_type,activity_id) values ($1,$2,$3,$4,$5,'assessment',$6)", [ids.assignment, tenants[0], professional, individual, email(individual), ids.assessment]);
    await db.query("insert into public.assignments (id,tenant_id,assigner_id,assignee_id) values ($1,$2,$3,$3)", [ids.hidden, tenants[1], other]);
    await db.query("insert into public.assignments (id,tenant_id,assigner_id,assignee_id,status) values ($1,$2,$3,$4,'recommended')", [`recommend-${suffix}`, tenants[0], professional, individual]);
    await db.query("insert into public.assignments (id,tenant_id,assigner_id,assignee_id,status,credits_required) values ($1,$2,$3,$4,'cancelled',10)", [`unpaid-${suffix}`, tenants[0], professional, individual]);
    await db.query("insert into public.assessment_attempts (id,tenant_id,assessment_id,user_id) values ($1,$2,$3,$4)", [`hidden-attempt-${suffix}`, tenants[1], ids.shared, other]);
  }, 60_000);
  afterAll(async () => { if (connected) { await db.query("rollback"); await db.end(); } });

  it("enforces memberships, ownership and consistent identities while preserving sharing", async () => {
    await actor(unregistered);
    await denied("insert into public.users (id,email,tenant_id,user_type,associated_company_id) values ($1,$2,$3,'professional',$4)", [unregistered, email(unregistered), tenants[0], company]);

    await actor(professional);
    expect(await count("select id from public.users where id=$1", [individual])).toBe(1);
    expect(await count("select id from public.users where id=$1", [other])).toBe(0);
    expect(await count("update public.users set full_name='Self edit' where id=$1", [professional])).toBe(1);
    expect(await count("update public.users set full_name='Forged edit' where id=$1", [individual])).toBe(0);
    for (const [table, column, prefix] of [
      ["wallets", "user_id", ""], ["wallet_transactions", "user_id", "ctx-tx-"],
      ["assessment_attempts", "user_id", "ctx-attempt-"], ["assessment_reports", "user_id", "ctx-report-"],
      ["assignments", "assigner_id", "ctx-assignment-"],
    ]) {
      const where = prefix ? ` and id like '${prefix}%'` : "";
      expect((await db.query(`select tenant_id from public.${table} where ${column}=$1${where}`, [professional])).rows).toEqual([{ tenant_id: tenants[0] }]);
    }
    expect(await count("select user_id from public.tenant_memberships where user_id=$1", [professional])).toBe(2);
    expect((await db.query("select app.tenant_member($1,$2) as member", [tenants[1], other])).rows[0].member).toBe(false);
    await denied("insert into public.assessment_attempts (tenant_id,assessment_id,user_id) values ($1,$2,$3)", [tenants[1], ids.shared, professional]);
    await actor(professional, tenants[1]);
    expect(await count("select id from public.users where id=$1", [company])).toBe(0);
    expect(await count("select id from public.users where id=$1", [other])).toBe(1);
    for (const [table, column, prefix] of [
      ["wallets", "user_id", ""], ["wallet_transactions", "user_id", "ctx-tx-"],
      ["assessment_attempts", "user_id", "ctx-attempt-"], ["assessment_reports", "user_id", "ctx-report-"],
      ["assignments", "assigner_id", "ctx-assignment-"],
    ]) {
      const where = prefix ? ` and id like '${prefix}%'` : "";
      expect((await db.query(`select tenant_id from public.${table} where ${column}=$1${where}`, [professional])).rows).toEqual([{ tenant_id: tenants[1] }]);
    }
    expect((await db.query("select app.tenant_member($1,$2) as member", [tenants[1], other])).rows[0].member).toBe(true);
    await db.query("insert into public.assessment_attempts (tenant_id,assessment_id,user_id) values ($1,$2,$3)", [tenants[1], ids.shared, professional]);
    await db.query("select set_config('request.headers', '{}', true)");
    expect(await count("select id from public.users where id=$1", [professional])).toBe(1);
    expect(await count("select id from public.users where id=$1", [individual])).toBe(0);
    expect(await count("select id from public.wallets where user_id=$1", [professional])).toBe(0);
    expect(await count("select id from public.assessment_attempts where user_id=$1", [professional])).toBe(0);
    expect(await count("select user_id from public.tenant_memberships where user_id=$1", [professional])).toBe(2);
    await denied("insert into public.assessment_attempts (tenant_id,assessment_id,user_id) values ($1,$2,$3)", [tenants[0], ids.shared, professional]);
    await db.query("select set_config('request.headers', 'not-json', true)");
    expect(await count("select id from public.wallets where user_id=$1", [professional])).toBe(0);
    await actor(professional, tenants[2]);
    expect(await count("select id from public.wallets where user_id=$1", [professional])).toBe(0);
    await actor(professional);
    await denied("update public.users set user_type='superadmin' where id=$1", [professional]);
    await denied("update public.users set tenant_id=$1 where id=$2", [tenants[2], professional]);
    await denied("update public.users set status='inactive' where id=$1", [professional]);
    await denied("update public.users set associated_company_id=$1 where id=$2", [company, professional]);
    await denied("update public.users set associated_professional_id=$1 where id=$2", [other, professional]);
    await denied("update public.tenant_memberships set user_type='company' where user_id=$1 and tenant_id=$2", [professional, tenants[0]]);
    await denied("update public.tenant_memberships set status='inactive' where user_id=$1 and tenant_id=$2", [professional, tenants[0]]);
    await denied("update public.tenant_memberships set associated_company_id=$1 where user_id=$2 and tenant_id=$3", [other, professional, tenants[0]]);
    await denied("update public.tenant_memberships set associated_professional_id=$1 where user_id=$2 and tenant_id=$3", [other, professional, tenants[0]]);
    await denied("insert into public.tenant_memberships (user_id,tenant_id,user_type) values ($1,$2,'company')", [professional, tenants[2]]);
    expect(await count("select user_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [individual, tenants[0]])).toBe(1);
    expect(await count("select user_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [other, tenants[2]])).toBe(0);
    expect((await db.query("select app.tenant_member($1,$2) as member", [tenants[2], other])).rows[0].member).toBe(false);
    await denied("insert into public.invitations (tenant_id,email,user_type,created_by_user_id,created_by_role) values ($1,$2,'individual',$3,'professional')", [tenants[1], email(unregistered), professional]);
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id) values ($1,$2,$3)", [tenants[1], professional, other]);
    expect(await count("select id from public.wallets where id=$1", [ids.wallet])).toBe(1);
    expect(await count("select id from public.wallets where id=$1", [ids.otherWallet])).toBe(0);
    expect(await count("select id from public.cohorts where id=$1", [`cohort-a-${suffix}`])).toBe(1);
    expect(await count("select id from public.cohorts where id=$1", [`cohort-b-${suffix}`])).toBe(0);
    expect(await count("select id from public.cohort_members where id=$1", [`member-a-${suffix}`])).toBe(1);
    expect(await count("select id from public.cohort_members where id=$1", [`member-bad-${suffix}`])).toBe(0);
    expect(await count("select id from public.cohort_assignments where id=$1", [`cohort-assignment-a-${suffix}`])).toBe(1);
    expect(await count("select id from public.development_plans where id=$1", [`${tenants[0]}__${individual}`])).toBe(1);
    await denied("insert into public.development_plans (id,tenant_id,subject_user_id,creator_user_id,creator_role) values ($1,$2,$3,$3,'professional')", [`${tenants[0]}__${professional}`, tenants[0], professional]);
    expect(await count("update public.development_plans set data=$1 where id=$2", [JSON.stringify({ plans: [{ id: "forged" }] }), `${tenants[0]}__${individual}`])).toBe(0);
    await denied("insert into public.cohorts (tenant_id) values ($1)", [tenants[0]]);
    await denied("insert into public.cohort_members (cohort_id,tenant_id) values ($1,$2)", [`cohort-a-${suffix}`, tenants[0]]);
    await denied("insert into public.cohort_assignments (cohort_id,tenant_id) values ($1,$2)", [`cohort-a-${suffix}`, tenants[0]]);
    expect(await count("update public.cohorts set data='{}' where id=$1", [`cohort-a-${suffix}`])).toBe(0);
    expect(await count("select id from public.bot_hero_requests where id=$1", [`bot-own-${suffix}`])).toBe(1);
    expect(await count("select id from public.bot_hero_requests where id=$1", [`bot-other-${suffix}`])).toBe(0);
    expect(await count("select id from public.bot_hero_requests where id=$1", [`bot-public-${suffix}`])).toBe(1);
    await denied("insert into public.bot_hero_requests (tenant_id,professional_id,status) values ($1,$2,'approved')", [tenants[0], professional]);
    expect(await count("update public.bot_hero_requests set status='approved' where id=$1", [`bot-own-${suffix}`])).toBe(0);
    await denied("insert into public.assessments (id,tenant_id,name,data) values ($1,$2,'forged',$3)", [`bad-content-${suffix}`, tenants[0], JSON.stringify({ promotionCharge: { creditsDeducted: 1 } })]);
    expect(await count("update public.assessments set data=$1 where id=$2", [JSON.stringify({ promotionChargeTxId: "forged" }), ids.assessment])).toBe(0);
    await denied("insert into public.coin_orders (tenant_id,user_id,status) values ($1,$2,'completed')", [tenants[0], professional]);
    expect(await count("update public.coin_orders set status='completed' where id=$1", [`order-${suffix}`])).toBe(0);
    expect(await count("select id from public.coin_requests where id=$1", [`request-${suffix}`])).toBe(1);
    expect(await count("select id from public.cashout_requests where id=$1", [`cashout-${suffix}`])).toBe(1);
    await denied("insert into public.coin_requests (tenant_id,requester_professional_id,amount) values ($1,$2,1)", [tenants[0], professional]);
    await denied("insert into public.cashout_requests (tenant_id,requester_user_id) values ($1,$2)", [tenants[0], professional]);
    expect(await count("update public.coin_requests set status='approved' where id=$1", [`request-${suffix}`])).toBe(0);
    expect(await count("update public.cashout_requests set status='approved' where id=$1", [`cashout-${suffix}`])).toBe(0);
    await denied("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3)", [`forged-${suffix}`, tenants[0], individual]);
    expect(await count("update public.wallets set tenant_id=$1 where id=$2", [tenants[1], ids.wallet])).toBe(0);
    expect(await count("update public.wallets set user_id=$1 where id=$2", [individual, ids.wallet])).toBe(0);
    expect(await count("update public.wallets set available_coins=1 where id=$1", [ids.wallet])).toBe(0);
    const tx = "insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,coins) values ($1,$2,$3,$4,'debit',1)";
    await denied(tx, [`tx-${suffix}`, ids.wallet, tenants[0], professional]);
    await denied(tx, [`tx-forged-${suffix}`, ids.otherWallet, tenants[0], professional]);
    await denied(tx, [`tx-other-${suffix}`, ids.wallet, tenants[0], individual]);

    expect(await count("select id from public.assignments where id=$1", [ids.assignment])).toBe(1);
    const conflictingWrites = [
      { table: "assignments", id: ids.assignment, row: { id: ids.assignment, status: "temporary" } },
      { table: "assessment_attempts", id: `hidden-attempt-${suffix}`, row: { id: `hidden-attempt-${suffix}`, tenant_id: tenants[0], assessment_id: ids.shared, user_id: professional } },
    ];
    expect((await db.query("select public.apply_writes($1) as result", [JSON.stringify(conflictingWrites)])).rows[0].result).toEqual({ ok: false, conflict: `assessment_attempts/hidden-attempt-${suffix}` });
    expect((await db.query("select status from public.assignments where id=$1", [ids.assignment])).rows[0].status).toBe("assigned");
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id) values ($1,$2,$3)", [tenants[0], individual, professional]);
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id) values ($1,$2,$3)", [tenants[0], professional, other]);
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id,assignee_email) values ($1,$2,$3,$4)", [tenants[0], professional, individual, email(other)]);
    await denied("update public.assignments set assignee_id=$1 where id=$2", [professional, ids.assignment]);
    await denied("update public.assignments set tenant_id=$1 where id=$2", [tenants[1], ids.assignment]);
    await db.query("insert into public.invitations (id,tenant_id,email,user_type,created_by_user_id,created_by_role,associated_professional_id) values ($1,$2,$3,'individual',$4,'professional',$4)", [ids.invitation, tenants[0], email(unregistered), professional]);
    await denied("insert into public.invitations (tenant_id,email,user_type,created_by_user_id,created_by_role) values ($1,$2,'individual',$3,'professional')", [tenants[0], email(unregistered).toUpperCase(), professional], "23505");
    await denied("insert into public.invitations (tenant_id,email,user_type,created_by_user_id,created_by_role,associated_professional_id) values ($1,$2,'individual',$3,'professional',$4)", [tenants[0], email(other), professional, other]);
    await denied("insert into public.invitations (tenant_id,email,user_type,created_by_user_id,created_by_role) values ($1,$2,'company',$3,'professional')", [tenants[0], email(other), professional]);
    await denied("update public.invitations set status='claimed', claimed_user_id=$1 where id=$2", [professional, ids.invitation]);
    await denied("update public.invitations set tenant_id=$1 where id=$2", [tenants[1], ids.invitation]);

    await actor(individual);
    const selfWallet = `${tenants[1]}::${individual}`;
    await denied("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3)", [selfWallet, tenants[1], individual]);
    await denied(tx, [`tx-self-${suffix}`, ids.wallet, tenants[0], individual]);
    await denied("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3)", [other, tenants[0], individual]);
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id) values ($1,$2,$2)", [tenants[0], individual]);
    await denied("insert into public.assignments (tenant_id,assigner_id,assignee_id) values ($1,$2,$3)", [tenants[0], individual, professional]);
    await denied("update public.assignments set status='assigned' where id=$1", [`recommend-${suffix}`]);
    await denied("update public.assignments set status='cancelled' where id=$1", [`recommend-${suffix}`]);
    await denied("update public.assignments set status='assigned' where id=$1", [`unpaid-${suffix}`]);
    await denied("update public.assignments set coins_deducted=1 where id=$1", [ids.assignment]);
    expect(await count("update public.assignments set status='in_progress' where id=$1", [ids.assignment])).toBe(1);
    await denied("insert into public.assignments (id,tenant_id,assigner_id,assignee_id,assignee_email,activity_type,activity_id,status) values ($1,$2,$3,$4,$5,'assessment',$6,'completed') on conflict (id) do update set status=excluded.status", [ids.assignment, tenants[0], professional, individual, email(individual), ids.assessment]);
    const assignmentVersion = (await db.query("select updated_at::text as version from public.assignments where id=$1", [ids.assignment])).rows[0].version;
    const writes = [
      { table: "assessment_attempts", op: "upsert", id: ids.attempt, row: { id: ids.attempt, tenant_id: tenants[0], assessment_id: ids.assessment, assignment_id: ids.assignment, user_id: individual } },
      { table: "assessment_reports", op: "upsert", id: ids.report, row: { id: ids.report, tenant_id: tenants[0], assessment_id: ids.assessment, attempt_id: ids.attempt, assignment_id: ids.assignment, user_id: individual } },
      { table: "assignments", op: "upsert", id: ids.assignment, row: { id: ids.assignment, status: "completed" } },
    ];
    const expected = [
      { table: "assignments", id: ids.assignment, version: assignmentVersion },
      { table: "assessment_attempts", id: ids.attempt, version: null },
      { table: "assessment_reports", id: ids.report, version: null },
    ];
    const stale = expected.map((entry) => entry.table === "assignments" ? { ...entry, version: "2000-01-01T00:00:00Z" } : entry);
    expect((await db.query("select public.apply_writes($1,$2) as result", [JSON.stringify(writes), JSON.stringify(stale)])).rows[0].result).toEqual({ ok: false, conflict: `assignments/${ids.assignment}` });
    expect(await count("select id from public.assessment_attempts where id=$1", [ids.attempt])).toBe(0);
    expect((await db.query("select public.apply_writes($1,$2) as result", [JSON.stringify(writes), JSON.stringify(expected)])).rows[0].result).toEqual({ ok: true });
    expect((await db.query("select status from public.assignments where id=$1", [ids.assignment])).rows[0].status).toBe("completed");
    const forged = [{ table: "assignments", id: `forged-${suffix}`, row: { id: `forged-${suffix}`, tenant_id: tenants[0], assigner_id: professional, assignee_id: individual } }];
    await denied("select public.apply_writes($1)", [JSON.stringify(forged)]);
    await denied("select public.apply_writes($1)", [JSON.stringify([{ table: "assignments", id: ids.assignment, row: { id: `mismatch-${suffix}`, status: "assigned" } }])], "22023");
    await denied("insert into public.assessment_attempts (tenant_id,assessment_id,assignment_id,user_id) values ($1,$2,$3,$4)", [tenants[0], ids.shared, ids.assignment, individual]);
    await denied("update public.assessment_attempts set tenant_id=$1,assessment_id=$2 where id=$3", [tenants[1], ids.shared, ids.attempt]);
    await denied("insert into public.assessment_reports (tenant_id,assessment_id,attempt_id,assignment_id,user_id) values ($1,$2,$3,$4,$5)", [tenants[0], ids.shared, ids.attempt, ids.assignment, individual]);
    await db.query("insert into public.assessment_attempts (tenant_id,assessment_id,user_id) values ($1,$2,$3)", [tenants[0], ids.shared, individual]);
    await actor(professional);
    expect(await count("select id from public.assessment_reports where id=$1", [ids.report])).toBe(1);
    await actor(company);
    expect(await count("select id from public.wallets where id=$1", [ids.wallet])).toBe(1);
    expect(await count("select id from public.assignments where id=$1", [ids.assignment])).toBe(1);
    expect(await count("select id from public.coin_requests where id=$1", [`request-${suffix}`])).toBe(1);
    expect(await count("select id from public.cashout_requests where id=$1", [`cashout-${suffix}`])).toBe(0);
    expect(await count("update public.users set full_name='Manager edit' where id=$1", [professional])).toBe(0);
    expect(await count("update public.wallets set available_coins=2 where id=$1", [ids.wallet])).toBe(0);
    expect(await count("update public.assessments set promoted=true where id=$1", [ids.assessment])).toBe(0);
    expect(await count("update public.bot_hero_requests set status='approved' where id=$1", [`bot-own-${suffix}`])).toBe(0);
    await denied(tx, [`tx-company-${suffix}`, ids.wallet, tenants[0], professional]);
    await db.query("insert into public.invitations (tenant_id,email,user_type,created_by_user_id,created_by_role,associated_company_id) values ($1,$2,'professional',$3,'company',$3)", [tenants[0], email(other), company]);
    await actor(other);
    expect(await count("select id from public.assignments where id=$1", [ids.assignment])).toBe(0);
    expect(await count("update public.assignments set status='completed' where id=$1", [ids.assignment])).toBe(0);
    await denied("select public.apply_writes($1)", [JSON.stringify([{ table: "assignments", id: ids.assignment, row: { id: ids.assignment, status: "completed" } }])]);
    expect(await count("select id from public.assessment_reports where id=$1", [ids.report])).toBe(0);
    expect(await count("select id from public.invitations where id=$1", [ids.invitation])).toBe(0);
    await actor(admin);
    expect(await count("select id from public.wallets where id=$1", [ids.wallet])).toBe(1);
    expect(await count("select id from public.assessment_reports where id=$1", [ids.report])).toBe(1);
    expect(await count("select id from public.users where id=$1", [other])).toBe(1);
    await db.query("insert into public.invitations (tenant_id,email,user_type) values ($1,$2,'individual')", [tenants[1], email(unregistered)]);
    expect(await count("update public.coin_orders set status='completed' where id=$1", [`order-${suffix}`])).toBe(0);
    expect(await count("update public.coin_requests set status='approved' where id=$1", [`request-${suffix}`])).toBe(0);
    expect(await count("update public.cashout_requests set status='approved' where id=$1", [`cashout-${suffix}`])).toBe(0);
    expect(await count("update public.wallets set available_coins=2 where id=$1", [ids.wallet])).toBe(0);
    await denied(tx, [`tx-admin-${suffix}`, ids.wallet, tenants[0], professional]);
    await db.query("set local role service_role");
    expect(await count("update public.coin_orders set status='completed' where id=$1", [`order-${suffix}`])).toBe(1);
    expect(await count("update public.coin_requests set status='approved' where id=$1", [`request-${suffix}`])).toBe(1);
    expect(await count("update public.cashout_requests set status='approved' where id=$1", [`cashout-${suffix}`])).toBe(1);
    expect(await count("update public.wallets set available_coins=2 where id=$1", [ids.wallet])).toBe(1);
    expect(await count("update public.assessments set promoted=true where id=$1", [ids.assessment])).toBe(1);
    expect(await count("update public.bot_hero_requests set status='approved' where id=$1", [`bot-own-${suffix}`])).toBe(1);
    const versionBefore = (await db.query("select updated_at::text as version from public.cohorts where id=$1", [`cohort-a-${suffix}`])).rows[0].version;
    const versionAfter = (await db.query("update public.cohorts set data='{}' where id=$1 returning updated_at::text as version", [`cohort-a-${suffix}`])).rows[0].version;
    const versionAgain = (await db.query("update public.cohorts set data='{}' where id=$1 returning updated_at::text as version", [`cohort-a-${suffix}`])).rows[0].version;
    expect((await db.query("select $1::timestamptz < $2::timestamptz and $2::timestamptz < $3::timestamptz as advanced", [versionBefore, versionAfter, versionAgain])).rows[0].advanced).toBe(true);
    expect(await count("update public.development_plans set data=$1 where id=$2", [JSON.stringify({ plans: [{ id: "trusted" }] }), `${tenants[0]}__${individual}`])).toBe(1);
    await db.query(tx, [`tx-service-${suffix}`, ids.wallet, tenants[0], professional]);
    await db.query("insert into public.wallets (id,tenant_id,user_id) values ($1,$2,$3)", [selfWallet, tenants[1], individual]);
    expect((await db.query("select public.apply_writes($1) as result", [JSON.stringify([{ table: "assignments", id: ids.hidden, op: "delete" }])])).rows[0].result).toEqual({ ok: true });
    expect(await count("select id from public.assignments where id=$1", [ids.hidden])).toBe(0);
    await db.query("reset role");
    await db.query("update public.users set status='inactive' where id in ($1,$2)", [admin, professional]);
    await actor(admin);
    expect(await count("select id from public.wallets where id=$1", [ids.wallet])).toBe(0);
    await denied("update public.users set status='active' where id=$1", [admin]);
    await actor(professional);
    expect(await count("select id from public.wallets where id=$1", [ids.wallet])).toBe(1);
    await db.query("reset role");
    await db.query("update public.tenant_memberships set status='inactive' where tenant_id=$1 and user_id=$2", [tenants[0], individual]);
    await actor(individual);
    expect(await count("select id from public.assessment_reports where id=$1", [ids.report])).toBe(0);
    expect(await count("select id from public.assignments where id=$1", [ids.assignment])).toBe(0);
    expect(await count("select user_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [professional, tenants[0]])).toBe(0);
    expect(await count("select user_id from public.tenant_memberships where user_id=$1 and tenant_id=$2", [individual, tenants[0]])).toBe(1);
    await denied("insert into public.assessment_attempts (tenant_id,assessment_id,user_id) values ($1,$2,$3)", [tenants[0], ids.assessment, individual]);
    await db.query("set local role anon");
    expect(await count("select id from public.assessments where id=$1", [ids.shared])).toBe(1);
  }, 90_000);
});
