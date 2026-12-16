import type { CreateScopedManagedUserResult } from "@/services/manage-users.service";

export function managedUserFeedback(result: CreateScopedManagedUserResult, roleLabel: string): {
  success: string;
  warning: string;
} {
  if (!result.user.isPending) {
    return {
      success: result.operation === "associated"
        ? `Existing ${roleLabel} associated successfully.`
        : `${roleLabel} created successfully.`,
      warning: "",
    };
  }

  const pending = `Invitation for ${roleLabel} is pending sign-in.`;
  switch (result.deliveryStatus) {
    case "sent":
      return { success: `${pending} The email was submitted for delivery.`, warning: "" };
    case "blocked":
      return {
        success: pending,
        warning: "The invitation was saved, but email is disabled. Ask your studio administrator to enable it. Recreating the invitation will not resend it; the recipient can sign in with the invited email address.",
      };
    case "failed":
      return {
        success: pending,
        warning: "The invitation was saved, but the email could not be sent. Ask your studio administrator to check email settings. Recreating the invitation will not resend it; the recipient can sign in with the invited email address.",
      };
    case "not_sent":
      return {
        success: pending,
        warning: "This invitation already exists; no email was sent this time. The recipient can sign in using the invited email address.",
      };
    case "unknown":
      return {
        success: pending,
        warning: "The invitation was saved, but its email status is unknown. Recreating the invitation will not resend it.",
      };
  }
}
