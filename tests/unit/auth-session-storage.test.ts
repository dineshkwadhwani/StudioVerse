import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearActiveSession, clearStoredSession, storeSessionProfile } from "@/services/auth.service";
import { createTenantSessionController } from "@/lib/auth/tenant-session";
import type { SessionBootstrapResult } from "@/lib/auth/types";

describe("tenant session storage", () => {
  let items: Map<string, string>;
  beforeEach(() => {
    items = new Map();
    vi.stubGlobal("sessionStorage", {
      get length() { return items.size; },
      key: (index: number) => Array.from(items.keys())[index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("isolates studio profiles and clears legacy active values when switching", () => {
    const profile = {
      id: "one", tenantId: "coaching-studio", role: "company" as const,
      name: "One", email: "one@example.com", phone: "",
    };
    storeSessionProfile(profile);
    clearActiveSession();
    expect(items.has("cs_role")).toBe(false);
    expect(items.has("cs_profile:coaching-studio")).toBe(true);
    storeSessionProfile({ ...profile, tenantId: "training-studio", role: "individual" });
    expect(items.get("cs_role")).toBe("individual");
    expect(JSON.parse(items.get("cs_profile:coaching-studio")!).role).toBe("company");
    clearStoredSession();
    expect(items.size).toBe(0);
  });

  it("replaces a previous studio role only after the new membership is verified", async () => {
    const oldProfile = {
      id: "one", tenantId: "coaching-studio", role: "company" as const,
      name: "One", email: "one@example.com", phone: "",
    };
    storeSessionProfile(oldProfile);
    let resolve!: (result: SessionBootstrapResult) => void;
    const ready = vi.fn();
    const controller = createTenantSessionController({
      tenantId: "training-studio",
      bootstrap: () => new Promise((done) => { resolve = done; }),
      clearActive: clearActiveSession, clearAll: clearStoredSession,
      store: storeSessionProfile, pending: vi.fn(), ready,
    });
    const pending = controller.update("one");
    expect(items.has("cs_role")).toBe(false);
    expect(ready).not.toHaveBeenCalled();
    resolve({ status: "ok", claimed: false, profile: { ...oldProfile, tenantId: "training-studio", role: "individual" } });
    await pending;
    expect(items.get("cs_tenant")).toBe("training-studio");
    expect(items.get("cs_role")).toBe("individual");
    expect(ready).toHaveBeenCalledOnce();
  });
});
