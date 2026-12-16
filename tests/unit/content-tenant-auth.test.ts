import { describe, expect, it, vi } from "vitest";
import type { FnCaller } from "@/server/functions/types";

vi.mock("@/server/db", () => ({ adminDb: {} }));

import { assertContentManager, assertContentTenant } from "@/server/functions/content/shared";

function caller(userType: "company" | "professional" | "individual" | "superadmin", tenantId: string): FnCaller {
  return {
    uid: "user-1",
    email: null,
    profile: {
      id: "user-1",
      tenantId,
      userType,
      status: "active",
      fullName: "",
      associatedCompanyId: null,
    },
  };
}

describe("content tenant authorization", () => {
  it.each(["company", "professional"] as const)(
    "allows an active %s to manage their own studio, but not another studio",
    (role) => {
      const actor = caller(role, "coaching-studio");
      expect(() => assertContentManager(actor, "Programs")).not.toThrow();
      expect(() => assertContentTenant(actor, "coaching-studio")).not.toThrow();
      expect(() => assertContentTenant(actor, "training-studio")).toThrow("another studio");
    },
  );

  it("allows an active superadmin to manage a studio", () => {
    const actor = caller("superadmin", "platform");
    expect(() => assertContentManager(actor, "Events")).not.toThrow();
    expect(() => assertContentTenant(actor, "training-studio")).not.toThrow();
  });
});
