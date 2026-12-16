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
  if (text.includes("invalid login credentials")) {
    return "Incorrect email or password. If you have not set a password yet, use an email code.";
  }
  if (text.includes("same password")) {
    return "Your new password must be different from the old one.";
  }
  if (text.includes("password") && (text.includes("least") || text.includes("weak"))) {
    return "Choose a stronger password (at least 8 characters).";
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

export const MIN_PASSWORD_LENGTH = 8;

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const { error } = await createSupabaseBrowserClient().auth.signInWithPassword({
    email: normalizeEmail(email),
    password,
  });
  if (error) throw new Error(friendlyAuthError(error.message));
}

// True once the signed-in user has chosen a password (flag kept in auth user metadata).
export async function currentUserHasPassword(): Promise<boolean> {
  const { data } = await createSupabaseBrowserClient().auth.getUser();
  return data.user?.user_metadata?.password_set === true;
}

export function validateNewPassword(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password !== confirm) return "Passwords do not match.";
  return null;
}

// Requires a fresh session (right after an email-code sign-in).
export async function setUserPassword(password: string): Promise<void> {
  const { error } = await createSupabaseBrowserClient().auth.updateUser({
    password,
    data: { password_set: true },
  });
  if (error) throw new Error(friendlyAuthError(error.message));
}

// Resolves the signed-in user's profile for a studio (claims a pending invitation by email if present).
export async function bootstrapSession(tenantId: string, claimInvitation = true): Promise<SessionBootstrapResult> {
  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId, claimInvitation }),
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
  sessionStorage.setItem(`cs_profile:${profile.tenantId}`, JSON.stringify(profile));
  sessionStorage.setItem("cs_tenant", profile.tenantId);
  sessionStorage.setItem("cs_uid", profile.id);
  sessionStorage.setItem("cs_profile_id", profile.id);
  sessionStorage.setItem("cs_role", profile.role);
  sessionStorage.setItem("cs_name", profile.name);
  sessionStorage.setItem("cs_email", profile.email);
  sessionStorage.setItem("cs_phone", profile.phone);
}

export function clearActiveSession(): void {
  ["cs_uid", "cs_profile_id", "cs_role", "cs_name", "cs_email", "cs_phone", "cs_tenant"].forEach((key) =>
    sessionStorage.removeItem(key),
  );
}

export function clearStoredSession(): void {
  clearActiveSession();
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const key = sessionStorage.key(i);
    if (key?.startsWith("cs_profile:")) sessionStorage.removeItem(key);
  }
}
