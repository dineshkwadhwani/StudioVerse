/** Firebase-callable-shaped client for server handlers exposed at /api/fn/<name>. */
import { auth } from "@/lib/auth/client";

export type FirebaseFunctions = { readonly __functions: true };

export class FunctionsError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

export function getFunctions(): FirebaseFunctions {
  return { __functions: true };
}

export function httpsCallable<Input = unknown, Output = unknown>(_functions: FirebaseFunctions | unknown, name: string) {
  return async (input?: Input): Promise<{ data: Output }> => {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    const response = await fetch(`/api/fn/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ data: input ?? {} }),
    });
    const payload = (await response.json().catch(() => ({}))) as { data?: Output; error?: { code?: string; message?: string; details?: unknown } };
    if (!response.ok) {
      throw new FunctionsError(payload.error?.code ?? "internal", payload.error?.message ?? "Request failed.", payload.error?.details);
    }
    return { data: payload.data as Output };
  };
}
