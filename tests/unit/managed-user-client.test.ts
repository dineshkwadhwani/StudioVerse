import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/client", () => ({
  auth: { currentUser: { getIdToken: async () => "token" } },
}));
vi.mock("@/services/firebase", () => ({ db: {} }));

import {
  createScopedManagedUser,
  createScopedManagedUserForBulk,
  lookupScopedUserByEmail,
} from "@/services/manage-users.service";

afterEach(() => vi.unstubAllGlobals());

describe("managed-user client requests", () => {
  it("uses each request's studio and preserves pending invitations", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true,
      json: async () => ({ operation: "created", deliveryStatus: "failed", user: {
        id: "invitation", tenantId: "training-studio", userType: "individual",
        firstName: "Jane", lastName: "Doe", isPending: true, invitationId: "invitation",
      } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createScopedManagedUser({
      tenantId: "training-studio", targetUserType: "individual", firstName: "Jane", lastName: "Doe",
      email: "Jane@example.com", phoneE164: "9876543210",
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      tenantId: "training-studio", email: "jane@example.com", phoneE164: "+919876543210",
    });
    expect(result.user).toMatchObject({ isPending: true, invitationId: "invitation" });
    expect(result.deliveryStatus).toBe("failed");
  });

  it.each([undefined, "unrecognized"])("treats a missing or unrecognized delivery status as unknown", async (deliveryStatus) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, json: async () => ({ operation: "created", deliveryStatus, user: { id: "invitation", isPending: true } }),
    })));
    const result = await createScopedManagedUser({
      tenantId: "training-studio", targetUserType: "individual", firstName: "Jane", lastName: "Doe",
      email: "Jane@example.com", phoneE164: "9876543210",
    });
    expect(result.deliveryStatus).toBe("unknown");
  });

  it("sends the selected tenant and normalized email for lookup", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ found: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    await lookupScopedUserByEmail({ tenantId: "coaching-studio", targetUserType: "individual", email: " Jane@Example.com " });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      action: "lookup", tenantId: "coaching-studio", email: "jane@example.com",
    });
  });

  it("requests duplicate-safe creation for bulk-imported users", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<{
      ok: boolean;
      json: () => Promise<{ operation: string }>;
    }>>(async () => ({
      ok: true,
      json: async () => ({ operation: "skipped" }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const operation = await createScopedManagedUserForBulk({
      tenantId: "training-studio",
      targetUserType: "individual",
      firstName: "Jane",
      lastName: "Doe",
      email: "Jane@example.com",
      phoneE164: "9876543210",
    });

    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      tenantId: "training-studio",
      email: "jane@example.com",
      phoneE164: "+919876543210",
      skipExisting: true,
    });
    expect(operation).toBe("skipped");
  });
});
