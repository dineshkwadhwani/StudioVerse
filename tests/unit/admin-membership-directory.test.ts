import { describe, expect, it } from "vitest";
import { mapAdminMembershipDirectory } from "@/services/admin-users.service";

describe("admin studio directory", () => {
  it("shows each studio's own role, status and associations without changing the shared profile", () => {
    const user = {
      id: "one", full_name: "Shared", email: "one@example.invalid", phone_e164: null,
      user_type: "company" as const, status: "inactive" as const, tenant_id: "coaching-studio",
      company_name: "Original", updated_at: "user-version",
    };
    const result = mapAdminMembershipDirectory({
      users: [user],
      memberships: [
        { user_id: "one", tenant_id: "coaching-studio", user_type: "company", status: "inactive",
          company_name: "Original", associated_company_id: null, associated_professional_id: null, updated_at: "old-version" },
        { user_id: "one", tenant_id: "training-studio", user_type: "individual", status: "active",
          company_name: "New", associated_company_id: "company", associated_professional_id: "coach", updated_at: "new-version" },
      ],
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ tenantId: "coaching-studio", userType: "company", status: "inactive" });
    expect(result[1]).toMatchObject({
      tenantId: "training-studio", userType: "individual", status: "active",
      associatedCompanyId: "company", associatedProfessionalId: "coach",
      userUpdatedAt: "user-version", membershipUpdatedAt: "new-version",
    });
    expect(user).toMatchObject({ user_type: "company", status: "inactive", company_name: "Original" });
  });
});
