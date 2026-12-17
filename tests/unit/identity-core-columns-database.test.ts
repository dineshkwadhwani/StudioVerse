import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)("identity core column migration", () => {
  it("backfills invitation provenance without changing timestamps or flexible data", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("set local statement_timeout = '30s'");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='tenant_memberships' and column_name='invitation_id'",
      );
      if (applied.rowCount) skip();

      const migration = await readFile(
        "supabase/migrations/20260101000021_identity_core_columns.sql",
        "utf8",
      );
      const tenantId = `identity-columns-${randomUUID()}`;
      const invalidUserId = randomUUID();
      const legacyUserId = randomUUID();
      const noInvitationUserId = randomUUID();
      const postMigrationUserId = randomUUID();
      const newClaimUserId = randomUUID();
      const secondaryTenantId = `identity-secondary-${randomUUID()}`;
      const invitationId = `synthetic-invitation-${randomUUID()}`;
      const postMigrationInvitationId = `post-migration-invitation-${randomUUID()}`;
      const secondaryInvitationId = `secondary-invitation-${randomUUID()}`;
      const newInvitationId = `new-invitation-${randomUUID()}`;
      const createdAt = "2024-01-02T03:04:05.000Z";
      const updatedAt = "2024-02-03T04:05:06.000Z";

      await client.query("insert into public.tenants (id,name) values ($1,$1)", [tenantId]);

      await client.query("savepoint invalid_json");
      await client.query("insert into auth.users (id,email) values ($1,$2)", [
        invalidUserId,
        `${invalidUserId}@example.invalid`,
      ]);
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name,data) values ($1,$2,$3,'individual','Invalid type',$4::jsonb)",
        [
          invalidUserId,
          tenantId,
          `${invalidUserId}@example.invalid`,
          JSON.stringify({ invitationId: 17 }),
        ],
      );
      await expect(client.query(migration)).rejects.toThrow(
        "Unexpected tenant membership invitationId JSON value",
      );
      await client.query("rollback to savepoint invalid_json");

      await client.query("insert into auth.users (id,email) values ($1,$2),($3,$4)", [
        legacyUserId,
        `${legacyUserId}@example.invalid`,
        noInvitationUserId,
        `${noInvitationUserId}@example.invalid`,
      ]);
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name,data) values ($1,$2,$3,'individual','Legacy member',$4::jsonb),($5,$2,$6,'individual','No invitation',$7::jsonb)",
        [
          legacyUserId,
          tenantId,
          `${legacyUserId}@example.invalid`,
          JSON.stringify({
            invitationId,
            companyPosition: "Founder",
            retainedConfiguration: { keep: true },
          }),
          noInvitationUserId,
          `${noInvitationUserId}@example.invalid`,
          JSON.stringify({ companyPosition: "Member", retained: ["a", "b"] }),
        ],
      );

      await client.query("alter table public.tenant_memberships disable trigger set_updated_at");
      await client.query(
        "update public.tenant_memberships set data=data || case when user_id=$1 then $2::jsonb else $3::jsonb end where tenant_id=$4 and user_id=any($5::uuid[])",
        [
          legacyUserId,
          JSON.stringify({ retainedConfiguration: { keep: true } }),
          JSON.stringify({ retained: ["a", "b"] }),
          tenantId,
          [legacyUserId, noInvitationUserId],
        ],
      );
      await client.query(
        "update public.tenant_memberships set created_at=$1, updated_at=$2 where user_id=$3 and tenant_id=$4",
        [createdAt, updatedAt, legacyUserId, tenantId],
      );
      await client.query("alter table public.tenant_memberships enable trigger set_updated_at");
      await client.query(migration);

      const backfilled = await client.query(
        "select invitation_id,data,created_at,updated_at from public.tenant_memberships where user_id=$1 and tenant_id=$2",
        [legacyUserId, tenantId],
      );
      expect(backfilled.rows[0]).toEqual({
        invitation_id: invitationId,
        data: {
          companyPosition: "Founder",
          retainedConfiguration: { keep: true },
        },
        created_at: new Date(createdAt),
        updated_at: new Date(updatedAt),
      });

      const withoutInvitation = await client.query(
        "select invitation_id,data from public.tenant_memberships where user_id=$1 and tenant_id=$2",
        [noInvitationUserId, tenantId],
      );
      expect(withoutInvitation.rows[0]).toEqual({
        invitation_id: null,
        data: { companyPosition: "Member", retained: ["a", "b"] },
      });

      await client.query("insert into auth.users (id,email) values ($1,$2)", [
        postMigrationUserId,
        `${postMigrationUserId}@example.invalid`,
      ]);
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name,data) values ($1,$2,$3,'individual','Post-migration member',$4::jsonb)",
        [
          postMigrationUserId,
          tenantId,
          `${postMigrationUserId}@example.invalid`,
          JSON.stringify({ invitationId: postMigrationInvitationId }),
        ],
      );
      const sqlWriter = await client.query(
        "select invitation_id,data ? 'invitationId' as has_json_alias from public.tenant_memberships where user_id=$1 and tenant_id=$2",
        [postMigrationUserId, tenantId],
      );
      expect(sqlWriter.rows[0]).toEqual({
        invitation_id: postMigrationInvitationId,
        has_json_alias: false,
      });

      const source = await client.query("select data->>'invitationId' as id from public.users where id=$1", [postMigrationUserId]);
      expect(source.rows[0].id).toBe(postMigrationInvitationId);

      await client.query("insert into public.tenants (id,name) values ($1,$1)", [secondaryTenantId]);
      await client.query("insert into auth.users (id,email) values ($1,$2)", [
        newClaimUserId,
        `${newClaimUserId}@example.invalid`,
      ]);
      await client.query(
        "insert into public.invitations (id,tenant_id,email,user_type,status) values ($1,$2,$3,'individual','pending'),($4,$2,$5,'individual','pending')",
        [secondaryInvitationId, secondaryTenantId, `${legacyUserId}@example.invalid`, newInvitationId, `${newClaimUserId}@example.invalid`],
      );
      await client.query("select public.claim_tenant_invitation($1,$2,$3)", [
        legacyUserId, `${legacyUserId}@example.invalid`, secondaryTenantId,
      ]);
      await client.query("select public.claim_tenant_invitation($1,$2,$3)", [
        newClaimUserId, `${newClaimUserId}@example.invalid`, secondaryTenantId,
      ]);
      const claims = await client.query(
        "select user_id,invitation_id,data ? 'invitationId' as has_json_alias from public.tenant_memberships where tenant_id=$1 order by invitation_id",
        [secondaryTenantId],
      );
      expect(claims.rows).toEqual([
        { user_id: newClaimUserId, invitation_id: newInvitationId, has_json_alias: false },
        { user_id: legacyUserId, invitation_id: secondaryInvitationId, has_json_alias: false },
      ]);
      const permission = await client.query(
        "select has_function_privilege('authenticated','public.claim_tenant_invitation(uuid,text,text)','execute') as allowed",
      );
      expect(permission.rows[0].allowed).toBe(false);
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);

  it("records invitation provenance for new and existing identities after migration", async ({ skip }) => {
    const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
      await client.query("begin");
      const applied = await client.query(
        "select 1 from information_schema.columns where table_schema='public' and table_name='tenant_memberships' and column_name='invitation_id'",
      );
      if (!applied.rowCount) skip();
      const home = `home-${randomUUID()}`;
      const tenant = `invited-${randomUUID()}`;
      const existing = randomUUID();
      const newcomer = randomUUID();
      const firstInvitation = `existing-${randomUUID()}`;
      const secondInvitation = `new-${randomUUID()}`;
      await client.query("insert into public.tenants (id,name) values ($1,$1),($2,$2)", [home, tenant]);
      await client.query("insert into auth.users (id,email) values ($1,$2),($3,$4)", [
        existing, `${existing}@example.invalid`, newcomer, `${newcomer}@example.invalid`,
      ]);
      await client.query(
        "insert into public.users (id,tenant_id,email,user_type,full_name) values ($1,$2,$3,'individual','Existing')",
        [existing, home, `${existing}@example.invalid`],
      );
      await client.query(
        "insert into public.invitations (id,tenant_id,email,user_type,status) values ($1,$2,$3,'individual','pending'),($4,$2,$5,'individual','pending')",
        [firstInvitation, tenant, `${existing}@example.invalid`, secondInvitation, `${newcomer}@example.invalid`],
      );
      await client.query("select public.claim_tenant_invitation($1,$2,$3)", [existing, `${existing}@example.invalid`, tenant]);
      await client.query("select public.claim_tenant_invitation($1,$2,$3)", [newcomer, `${newcomer}@example.invalid`, tenant]);
      const result = await client.query(
        "select user_id,invitation_id,data ? 'invitationId' as has_json_alias from public.tenant_memberships where tenant_id=$1 order by invitation_id",
        [tenant],
      );
      expect(result.rows).toEqual([
        { user_id: existing, invitation_id: firstInvitation, has_json_alias: false },
        { user_id: newcomer, invitation_id: secondInvitation, has_json_alias: false },
      ]);
    } finally {
      await client.query("rollback");
      await client.end();
    }
  }, 60_000);
});
