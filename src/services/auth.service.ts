import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { RegisterableRole, SessionBootstrapResult, SessionProfile } from "@/lib/auth/types";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function isValidEmail(input: string): boolean {
  return EMAIL_PATTERN.test(normalizeEmail(input));
}

function friendlyAuthError(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("rate limit") || text.includes("too many") || text.includes("seconds")) {
    return "Too many attempts. Please wait a minute and try again.";
  }
  if (text.includes("expired") || text.includes("invalid")) {
    return "That code is invalid or has expired. Please try again or request a new code.";
  }
  return "Something went wrong. Please try again.";
}

export async function sendEmailOtp(email: string): Promise<void> {
  const { error } = await createSupabaseBrowserClient().auth.signInWithOtp({
    email: normalizeEmail(email),
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(friendlyAuthError(error.message));
}

export async function verifyEmailOtp(email: string, code: string): Promise<void> {
  const { error } = await createSupabaseBrowserClient().auth.verifyOtp({
    email: normalizeEmail(email),
    token: code.trim(),
    type: "email",
  });
  if (error) throw new Error(friendlyAuthError(error.message));
}

// Resolves the signed-in user's profile for a studio (claims a pending invitation by email if present).
export async function bootstrapSession(tenantId: string): Promise<SessionBootstrapResult> {
  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId }),
  });
  const payload = (await response.json().catch(() => ({}))) as SessionBootstrapResult & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Could not load your profile.");
  return payload;
}

export type RegisterInput = {
  tenantId: string;
  userType: RegisterableRole;
  fullName: string;
  phone?: string;
  companyName?: string;
  position?: string;
};

export async function registerProfile(input: RegisterInput): Promise<SessionProfile> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = (await response.json().catch(() => ({}))) as { profile?: SessionProfile; error?: string };
  if (!response.ok || !payload.profile) throw new Error(payload.error ?? "Registration failed.");
  return payload.profile;
}

// Mirrors the profile into sessionStorage for the existing cs_* readers.
export function storeSessionProfile(profile: SessionProfile): void {
  sessionStorage.setItem("cs_uid", profile.id);
  sessionStorage.setItem("cs_profile_id", profile.id);
  sessionStorage.setItem("cs_role", profile.role);
  sessionStorage.setItem("cs_name", profile.name);
  sessionStorage.setItem("cs_email", profile.email);
  sessionStorage.setItem("cs_phone", profile.phone);
}

export function clearStoredSession(): void {
  ["cs_uid", "cs_profile_id", "cs_role", "cs_name", "cs_email", "cs_phone"].forEach((key) =>
    sessionStorage.removeItem(key),
  );
}
