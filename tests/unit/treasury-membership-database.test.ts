import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.STUDIOVERSE_TEST_DATABASE_URL;
describe.skipIf(!connectionString)("studio treasury debit and refund migration", () => {
  const db = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  const key = randomUUID();
  const a = `treasury-a-${key}`, b = `treasury-b-${key}`, legacy = `treasury-legacy-${key}`;
  const creator = randomUUID(), company = randomUUID(), buyer = randomUUID();
  const wallet = (tenant: string, user: string) => `${tenant}::${user}`;
  const treasury = (tenant: string) => `treasury::${tenant}`;
  const id = (prefix: string) => `${prefix}-${key}`;
  let connected = false;
  async function denied(sql: string, params: unknown[], code = "23514") {
    await db.query("savepoint expected_error");
    try { await expect(db.query(sql, params)).rejects.toMatchObject({ code }); }
    finally { await db.query("rollback to savepoint expected_error"); }
  }
  async function balance(walletId: string) {
    const result = await db.query("select available_coins,utilized_coins from public.wallets where id=$1", [walletId]);
    return result.rows[0];
  }
  const ledger = "insert into public.wallet_transactions (id,wallet_id,tenant_id,user_id,transaction_type,source,coins,activity_type,activity_id,linked_transaction_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
  beforeAll(async () => {
    await db.connect(); connected = true;
    await db.query("begin"); await db.query("set local statement_timeout='15s'");
    for (const tenant of [a, b, legacy]) await db.query("insert into public.tenants (id,name) values ($1,$1)", [tenant]);
    for (const user of [creator, company, buyer]) {
      await db.query("insert into auth.users (id,email) values ($1,$2)", [user, `${user}@example.invalid`]);
      await db.query("insert into public.users (id,email,tenant_id,user_type,full_name) values ($1,$2,$3,$4,$5)", [user, `${user}@example.invalid`, a, user === company ? "company" : "individual", "Test User"]);
    }
    await db.query("insert into public.tenant_memberships (user_id,tenant_id,user_type,associated_company_id) values ($1,$2,'company',null),($3,$2,'professional',$1),($4,$2,'individual',null),($4,$5,'individual',null)", [company, b, creator, buyer, legacy]);
    for (const tenant of [a, b, legacy]) await db.query("insert into public.wallets (id,tenant_id,user_id,available_coins,total_issued_coins) values ($1,$2,$3,100,100)", [wallet(tenant, buyer), tenant, buyer]);
    await db.query("insert into public.wallets (id,tenant_id,user_id,available_coins,total_issued_coins,utilized_coins) values ($1,$2,null,50,70,20),($3,$4,null,50,70,20)", [treasury(b), b, treasury(legacy), legacy]);
    await db.query("insert into public.programs (id,tenant_id,name,ownership_scope,owner_entity_id) values ($1,$2,'Creator A','professional',$3),($4,$5,'Creator B','professional',$3)", [id("program-a"), a, creator, id("program-b"), b]);
    await db.query("insert into public.programs (id,tenant_id,tenant_ids,name,ownership_scope,owner_entity_id) values ($1,$2,array[$3],'Shared','professional',$4)", [id("shared"), a, b, creator]);
    // Migration 07 has already credited this historical cashout debit to treasury.
    await db.query("insert into public.cashout_requests (id,tenant_id,requester_user_id,status,data) values ($1,$2,$3,'pending',$4)", [id("legacy-request"), legacy, buyer, JSON.stringify({ walletTransactionId: id("legacy-debit") })]);
    await db.query(ledger, [id("legacy-debit"), wallet(legacy, buyer), legacy, buyer, "debit", "cashout", 5, null, null, null]);
    await db.query(await readFile("supabase/migrations/20260101000014_treasury_membership_refunds.sql", "utf8"));
  }, 60_000);
  afterAll(async () => { if (connected) { await db.query("rollback"); await db.end(); } });

  it("routes each studio's creator earnings and prevents invalid relationship routing", async () => {
    await db.query(ledger, [id("assign-b"), wallet(b, buyer), b, buyer, "debit", "assignment", 7, "program", id("program-b"), null]);
    expect(await balance(wallet(b, company))).toEqual({ available_coins: 7, utilized_coins: 0 });
    expect((await db.query("select id from public.wallets where tenant_id=$1 and user_id=$2", [b, creator])).rowCount).toBe(0);
    await db.query(ledger, [id("assign-a"), wallet(a, buyer), a, buyer, "debit", "assignment", 6, "program", id("program-a"), null]);
    expect(await balance(wallet(a, creator))).toEqual({ available_coins: 6, utilized_coins: 0 });
    await db.query(ledger, [id("assign-shared"), wallet(b, buyer), b, buyer, "debit", "assignment", 2, "program", id("shared"), null]);
    expect(await balance(wallet(b, company))).toEqual({ available_coins: 9, utilized_coins: 0 });
    expect((await db.query("select id from public.wallet_transactions where id=$1", [`creator-earning-${id("assign-b")}`])).rowCount).toBe(1);
    await db.query(`${ledger} on conflict (id) do nothing`, [id("assign-b"), wallet(b, buyer), b, buyer, "debit", "assignment", 7, "program", id("program-b"), null]);
    expect(await balance(wallet(b, company))).toEqual({ available_coins: 9, utilized_coins: 0 });
    await denied(ledger, [id("wrong-activity"), wallet(b, buyer), b, buyer, "debit", "assignment", 3, "program", id("program-a"), null]);
    await db.query("update public.tenant_memberships set status='inactive' where user_id=$1 and tenant_id=$2", [company, b]);
    await denied(ledger, [id("inactive-company"), wallet(b, buyer), b, buyer, "debit", "assignment", 3, "program", id("program-b"), null]);
    await db.query("update public.tenant_memberships set status='active' where user_id=$1 and tenant_id=$2", [company, b]);
  }, 60_000);

  it("holds new cashouts and reverses verified charge refunds exactly once", async () => {
    await db.query("update public.wallets set available_coins=available_coins-10,utilized_coins=utilized_coins+10 where id=$1", [wallet(b, buyer)]);
    await db.query(ledger, [id("cashout"), wallet(b, buyer), b, buyer, "debit", "cashout", 10, null, id("request"), null]);
    expect(await balance(treasury(b))).toEqual({ available_coins: 50, utilized_coins: 20 });
    await db.query("update public.wallets set available_coins=available_coins+10,utilized_coins=utilized_coins-10 where id=$1", [wallet(b, buyer)]);
    await db.query(ledger, [id("cashout-refund"), wallet(b, buyer), b, buyer, "credit", "cashout", 10, null, id("request"), id("cashout")]);
    await db.query(`${ledger} on conflict (id) do nothing`, [id("cashout-refund"), wallet(b, buyer), b, buyer, "credit", "cashout", 10, null, id("request"), id("cashout")]);
    expect(await balance(wallet(b, buyer))).toEqual({ available_coins: 100, utilized_coins: 0 });
    expect(await balance(treasury(b))).toEqual({ available_coins: 50, utilized_coins: 20 });
    await denied(ledger, [id("duplicate-refund"), wallet(b, buyer), b, buyer, "credit", "cashout", 10, null, id("request"), id("cashout")], "23505");

    await db.query(ledger, [id("promotion"), wallet(b, buyer), b, buyer, "debit", "promotion", 10, null, id("promotion-request"), null]);
    expect(await balance(treasury(b))).toEqual({ available_coins: 60, utilized_coins: 10 });
    await denied(ledger, [id("bad-refund"), wallet(b, buyer), b, buyer, "credit", "promotion", 9, null, id("promotion-request"), id("promotion")]);
    await denied(ledger, [id("unlinked-refund"), wallet(b, buyer), b, buyer, "credit", "promotion", 10, null, id("promotion-request"), null]);
    await db.query("update public.wallets set available_coins=0 where id=$1", [treasury(b)]);
    await denied(ledger, [id("unfunded-refund"), wallet(b, buyer), b, buyer, "credit", "promotion", 10, null, id("promotion-request"), id("promotion")]);
    expect(await balance(treasury(b))).toEqual({ available_coins: 0, utilized_coins: 10 });
    await db.query("update public.wallets set available_coins=60 where id=$1", [treasury(b)]);
    await db.query(ledger, [id("promotion-refund"), wallet(b, buyer), b, buyer, "credit", "promotion", 10, null, id("promotion-request"), id("promotion")]);
    expect(await balance(treasury(b))).toEqual({ available_coins: 50, utilized_coins: 20 });
    expect((await db.query("select coins,transaction_type from public.wallet_transactions where id=$1", [`treasury-reversal-${id("promotion")}`])).rows[0]).toEqual({ coins: 10, transaction_type: "debit" });
    await denied(ledger, [id("promotion-repeat"), wallet(b, buyer), b, buyer, "credit", "promotion", 10, null, id("promotion-request"), id("promotion")], "23505");
  }, 60_000);

  it("reverses legacy cashout returns without guessing lost utilization history", async () => {
    expect(await balance(treasury(legacy))).toEqual({ available_coins: 55, utilized_coins: 15 });
    await db.query(ledger, [id("legacy-refund"), wallet(legacy, buyer), legacy, buyer, "credit", "cashout", 5, null, id("legacy-request"), id("legacy-debit")]);
    expect(await balance(treasury(legacy))).toEqual({ available_coins: 50, utilized_coins: 15 });
    const marker = await db.query("select data from public.wallet_transactions where id=$1", [`treasury-reversal-${id("legacy-debit")}`]);
    expect(marker.rows[0].data.legacyUtilizedReconciliationRequired).toBe(true);
  }, 60_000);
});
