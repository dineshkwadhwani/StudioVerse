import { auth } from "@/lib/auth/client";

export async function requestUserDirectory<T>(body: Record<string, unknown>): Promise<T[]> {
  if (!auth.currentUser) throw new Error("You must be signed in.");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/users/directory", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({})) as { users?: T[]; error?: string };
  if (!response.ok || !Array.isArray(payload.users)) throw new Error(payload.error ?? "Could not search users.");
  return payload.users;
}
