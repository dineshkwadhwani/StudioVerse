import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FnCaller } from "@/server/functions/types";

const mocks = vi.hoisted(() => ({ getDoc: vi.fn(), getDocs: vi.fn(), addDoc: vi.fn(), membership: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({
  adminDb: { getDoc: mocks.getDoc, getDocs: mocks.getDocs, addDoc: mocks.addDoc },
}));
vi.mock("@/server/tenant-membership", () => ({ getActiveTenantMembership: mocks.membership }));
vi.mock("@/lib/db/firestore", () => ({
  doc: (_db: unknown, table: string, id: string) => ({ table, id }),
  collection: (_db: unknown, table: string) => table,
  query: (...args: unknown[]) => args,
  where: (...args: unknown[]) => args,
  limit: (value: number) => value,
  serverTimestamp: () => "now",
}));

import { sendIntroMessage } from "@/server/functions/messaging/sendIntroMessage";

const caller: FnCaller = {
  uid: "sender",
  email: "sender@example.invalid",
  profile: {
    id: "sender", tenantId: "training-studio", userType: "professional", status: "active",
    fullName: "Sender", associatedCompanyId: null,
  },
};
const input = {
  tenantId: "training-studio", receiverUserId: "receiver", templateKey: "coach_company_t1",
  subject: "Hello", body: "Message",
};

beforeEach(() => {
  mocks.membership.mockReset().mockImplementation(async (id: string) => ({
    userType: id === "sender" ? "professional" : "individual",
    associatedCompanyId: null, associatedProfessionalId: null, companyName: null,
  }));
  mocks.getDoc.mockReset().mockImplementation(async ({ id }: { id: string }) => ({
    exists: () => true,
    data: () => ({ fullName: id, email: `${id}@example.invalid`, tenantId: "coaching-studio", userType: "individual" }),
  }));
  mocks.getDocs.mockReset().mockResolvedValue({ empty: true });
  mocks.addDoc.mockReset().mockResolvedValue({ id: "message" });
});

describe("studio-scoped messaging", () => {
  it("uses sender and receiver memberships from the selected studio", async () => {
    await expect(sendIntroMessage(input, caller)).resolves.toEqual({ status: "sent", messageId: "message" });
    expect(mocks.addDoc.mock.calls[0][1]).toMatchObject({
      tenantId: "training-studio", senderUserType: "professional", receiverUserType: "individual",
    });
  });

  it("rejects receivers without an active membership and a mismatched caller studio", async () => {
    mocks.membership.mockImplementation(async (id: string) => id === "receiver" ? null : ({
      userType: "professional", associatedCompanyId: null, associatedProfessionalId: null, companyName: null,
    }));
    await expect(sendIntroMessage(input, caller)).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(sendIntroMessage({ ...input, tenantId: "coaching-studio" }, caller))
      .rejects.toMatchObject({ code: "permission-denied" });
    expect(mocks.addDoc).not.toHaveBeenCalled();
  });
});
