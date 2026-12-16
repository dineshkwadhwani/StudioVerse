import { describe, expect, it } from "vitest";
import { managedUserFeedback } from "@/modules/users/utils/managed-user-feedback";
import type { CreateScopedManagedUserResult } from "@/services/manage-users.service";
import type { InvitationDeliveryStatus } from "@/types/invitation";

function result(deliveryStatus: InvitationDeliveryStatus, isPending = true): CreateScopedManagedUserResult {
  return {
    operation: isPending ? "created" : "associated",
    deliveryStatus,
    user: { isPending } as CreateScopedManagedUserResult["user"],
  };
}

describe("managed user invitation feedback", () => {
  it("describes provider acceptance without promising delivery", () => {
    const feedback = managedUserFeedback(result("sent"), "Participant");
    expect(feedback.success).toContain("submitted for delivery");
    expect(feedback.warning).toBe("");
  });

  it.each(["failed", "blocked", "unknown"] as const)("warns without losing the invitation on %s", (status) => {
    const feedback = managedUserFeedback(result(status), "Participant");
    expect(feedback.success).toContain("pending sign-in");
    expect(feedback.warning).toContain("invitation was saved");
    expect(feedback.warning).toContain("will not resend");
  });

  it("explains that no email was sent for a reused invitation", () => {
    const feedback = managedUserFeedback(result("not_sent"), "Participant");
    expect(feedback.warning).toContain("already exists");
    expect(feedback.warning).toContain("no email was sent");
  });

  it("does not show an email warning when associating an active member", () => {
    const feedback = managedUserFeedback(result("not_sent", false), "Participant");
    expect(feedback.success).toContain("associated successfully");
    expect(feedback.warning).toBe("");
  });
});
