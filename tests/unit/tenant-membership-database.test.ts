import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("tenant membership database migration", () => {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  let connected = false;
  const first = randomUUID();
  const second = randomUUID();
  const third = randomUUID();
  const professional = randomUUID();
  const firstEmail = `${first}@example.invalid`;
  const secondEmail = `${second}@example.invalid`;
  const thirdEmail = `${third}@example.invalid`;
  const professionalEmail = `${professional}@example.invalid`;
  const register = "select public.register_tenant_membership($1,$2,$3,$4,$5,$6,$7,$8) as profile";

  async function expectDatabaseError(code: string, sql: string, params: unknown[]) {
    await client.query("savepoint expected_error");
    await expect(client.query(sql, params)).rejects.toMatchObject({ code });
    await client.query("rollback to savepoint expected_error");
  }

  beforeAll(async () => {
    await client.connect();
    connected = true;
    await client.query("begin");
    await client.query("set local statement_timeout = '15s'");
    const existing = await client.query<{ applied: boolean }>(
      "select to_regclass('public.tenant_memberships') is not null as applied",
    );
    for (const [id, email] of [[first, firstEmail], [second, secondEmail], [third, thirdEmail], [professional, professionalEmail]]) {
      await client.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await client.query(
      "insert into public.users (id, email, tenant_id, user_type, full_name) values ($1,$2,$3,$4,$5)",
      [first, firstEmail, "coaching-studio", "individual", "Shared Name"],
    );
    if (!existing.rows[0].applied) {
      await client.query(await readFile("supabase/migrations/20260101000009_tenant_memberships.sql", "utf8"));
    }
  }, 30_000);

  afterAll(async () => {
    if (connected) {
      await client.query("rollback");
      await client.end();
    }
  });

  it("preserves the shared profile, isolates roles, and blocks cross-tenant wallet and assessment writes", async () => {
    const trainingRegistration = [first, "training-studio", firstEmail, "professional", "New Name", null, null, null];
    const registered = await client.query(register, trainingRegistration);
    expect(registered.rows[0].profile).toMatchObject({
      full_name: "Shared Name",
      tenant_id: "training-studio",
      user_type: "professional",
    });
    await expectDatabaseError("23505", register, trainingRegistration);
    await client.query(register, [second, "training-studio", secondEmail, "individual", "Second", null, null, null]);
    await client.query(register, [professional, "coaching-studio", professionalEmail, "professional", "Professional", null, null, null]);
    const memberships = await client.query(
      "select tenant_id, user_type from public.tenant_memberships where user_id = $1 order by tenant_id",
      [first],
    );
    expect(memberships.rows).toEqual([
      { tenant_id: "coaching-studio", user_type: "individual" },
      { tenant_id: "training-studio", user_type: "professional" },
    ]);

    await client.query(
      "insert into public.wallets (id, tenant_id, user_id) values ($1,$2,$3),($4,$5,$3),($6,$5,$7)",
      [`test-coaching-${first}`, "coaching-studio", first, `test-training-${first}`, "training-studio", `test-training-${second}`, second],
    );
    await client.query(
      "insert into public.assessments (id, tenant_id, name) values ($1,$2,$3),($4,$5,$3)",
      [`test-assessment-${first}`, "coaching-studio", "Test", `test-assessment-${second}`, "training-studio"],
    );
    await client.query(
      "insert into public.assessment_attempts (id, tenant_id, assessment_id, user_id) values ($1,$2,$3,$4),($5,$6,$7,$4)",
      [`test-attempt-coaching-${first}`, "coaching-studio", `test-assessment-${first}`, first,
        `test-attempt-training-${first}`, "training-studio", `test-assessment-${second}`],
    );
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [first]);
    const visible = await client.query("select user_id from public.tenant_memberships");
    expect(visible.rows).toEqual([{ user_id: first }, { user_id: first }]);
    const wallets = await client.query(
      "select tenant_id from public.wallets where user_id = $1 order by tenant_id",
      [first],
    );
    expect(wallets.rows).toEqual([{ tenant_id: "coaching-studio" }, { tenant_id: "training-studio" }]);
    const attempts = await client.query(
      "select tenant_id from public.assessment_attempts where user_id = $1 order by tenant_id",
      [first],
    );
    expect(attempts.rows).toEqual([{ tenant_id: "coaching-studio" }, { tenant_id: "training-studio" }]);
    await expectDatabaseError("42501", register, trainingRegistration);
    await expectDatabaseError("42501", "update public.tenant_memberships set user_type = 'company'", []);

    const walletWrite = "insert into public.wallet_transactions (id, wallet_id, tenant_id, user_id, transaction_type, coins) values ($1,$2,$3,$4,$5,$6)";
    await expectDatabaseError("42501", walletWrite, [`test-tx-owner-mismatch-${first}`, `test-training-${first}`, "training-studio", second, "credit", 1]);
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [second]);
    const attemptWrite = "insert into public.assessment_attempts (id, tenant_id, assessment_id, user_id) values ($1,$2,$3,$4)";
    const reportWrite = "insert into public.assessment_reports (id, tenant_id, assessment_id, user_id) values ($1,$2,$3,$4)";
    await expectDatabaseError("42501", walletWrite, [`test-tx-denied-${second}`, `test-coaching-${first}`, "training-studio", second, "credit", 1]);
    await expectDatabaseError("42501", walletWrite, [`test-tx-owner-mismatch-${second}`, `test-training-${first}`, "training-studio", second, "credit", 1]);
    await expectDatabaseError("42501", attemptWrite, [`test-attempt-denied-${second}`, "training-studio", `test-assessment-${first}`, second]);
    await expectDatabaseError("42501", reportWrite, [`test-report-denied-${second}`, "training-studio", `test-assessment-${first}`, second]);
    await client.query(walletWrite, [`test-tx-ok-${second}`, `test-training-${second}`, "training-studio", second, "credit", 1]);
    await client.query(attemptWrite, [`test-attempt-ok-${second}`, "training-studio", `test-assessment-${second}`, second]);
    await client.query(reportWrite, [`test-report-ok-${second}`, "training-studio", `test-assessment-${second}`, second]);
    await client.query("reset role");

    await client.query(
      "update public.tenant_memberships set status = 'inactive' where user_id = $1 and tenant_id = $2",
      [first, "training-studio"],
    );
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [first]);
    const inactiveWallets = await client.query(
      "select tenant_id from public.wallets where user_id = $1 order by tenant_id",
      [first],
    );
    expect(inactiveWallets.rows).toEqual([{ tenant_id: "coaching-studio" }]);
    const inactiveAttempts = await client.query(
      "select tenant_id from public.assessment_attempts where user_id = $1 order by tenant_id",
      [first],
    );
    expect(inactiveAttempts.rows).toEqual([{ tenant_id: "coaching-studio" }]);
    await expectDatabaseError("42501", attemptWrite, [
      `test-attempt-inactive-${first}`, "training-studio", `test-assessment-${second}`, first,
    ]);
    await client.query("reset role");

    const invitationId = `test-invitation-${second}`;
    const assignmentId = `test-assignment-${second}`;
    await client.query(
      "insert into public.invitations (id, tenant_id, email, user_type, full_name, associated_professional_id) values ($1,$2,$3,$4,$5,$6)",
      [invitationId, "coaching-studio", secondEmail, "individual", "Do not replace profile", first],
    );
    await client.query(
      "insert into public.assignments (id, tenant_id, assignee_email) values ($1,$2,$3),($4,$5,$3)",
      [assignmentId, "coaching-studio", secondEmail, `${assignmentId}-other`, "training-studio"],
    );
    const claimSql = "select public.claim_tenant_invitation($1,$2,$3) as profile";
    await expectDatabaseError("42501", claimSql, [second, firstEmail, "coaching-studio"]);
    await expectDatabaseError("22023", claimSql, [second, secondEmail, "coaching-studio"]);
    await client.query(
      "update public.invitations set associated_professional_id = $1 where id = $2",
      [professional, invitationId],
    );
    const claimed = await client.query(claimSql, [second, secondEmail, "coaching-studio"]);
    expect(claimed.rows[0].profile).toMatchObject({
      full_name: "Second",
      tenant_id: "coaching-studio",
      user_type: "individual",
    });
    const membership = await client.query(
      "select associated_professional_id, data from public.tenant_memberships where user_id = $1 and tenant_id = $2",
      [second, "coaching-studio"],
    );
    expect(membership.rows[0]).toMatchObject({
      associated_professional_id: professional,
      data: { invitationId },
    });
    const assignments = await client.query(
      "select tenant_id, assignee_id from public.assignments where assignee_email = $1 order by tenant_id",
      [secondEmail],
    );
    expect(assignments.rows).toEqual([
      { tenant_id: "coaching-studio", assignee_id: second },
      { tenant_id: "training-studio", assignee_id: null },
    ]);
    expect((await client.query(claimSql, [second, secondEmail, "coaching-studio"])).rows[0].profile).toBeNull();

    const newInvitation = `test-invitation-${third}`;
    await client.query(
      "insert into public.invitations (id, tenant_id, email, user_type, full_name) values ($1,$2,$3,$4,$5)",
      [newInvitation, "training-studio", thirdEmail, "professional", "New Invitee"],
    );
    const newClaim = await client.query(claimSql, [third, thirdEmail, "training-studio"]);
    expect(newClaim.rows[0].profile).toMatchObject({ full_name: "New Invitee", user_type: "professional" });
    const newMembership = await client.query(
      "select data from public.tenant_memberships where user_id = $1 and tenant_id = $2",
      [third, "training-studio"],
    );
    expect(newMembership.rows[0].data).toEqual({ invitationId: newInvitation });

    await client.query("set local role authenticated");
    await expectDatabaseError("42501", claimSql, [third, thirdEmail, "training-studio"]);
  }, 30_000);
});
