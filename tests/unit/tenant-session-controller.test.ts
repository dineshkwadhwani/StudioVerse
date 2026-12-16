import { describe, expect, it, vi } from "vitest";
import { createTenantSessionController } from "@/lib/auth/tenant-session";
import type { SessionBootstrapResult } from "@/lib/auth/types";

const profile = {
  id: "one", tenantId: "training-studio", role: "individual" as const,
  name: "One", email: "one@example.com", phone: "",
};

function setup(bootstrap: (tenantId: string) => Promise<SessionBootstrapResult>) {
  const deps = {
    tenantId: "training-studio", bootstrap,
    clearActive: vi.fn(), clearAll: vi.fn(), store: vi.fn(),
    pending: vi.fn(), ready: vi.fn(),
  };
  return { deps, controller: createTenantSessionController(deps) };
}

describe("tenant session bootstrap", () => {
  it("clears legacy keys before bootstrapping and gates until the target studio resolves", async () => {
    let resolve!: (value: SessionBootstrapResult) => void;
    const bootstrap = vi.fn(() => new Promise<SessionBootstrapResult>((done) => { resolve = done; }));
    const { deps, controller } = setup(bootstrap);
    const pending = controller.update("one");
    expect(deps.clearActive).toHaveBeenCalledOnce();
    expect(deps.ready).not.toHaveBeenCalled();
    expect(bootstrap).toHaveBeenCalledWith("training-studio");
    resolve({ status: "ok", claimed: false, profile });
    await pending;
    expect(deps.store).toHaveBeenCalledWith(profile);
    expect(deps.ready).toHaveBeenCalledOnce();
  });

  it.each([
    ["no membership", { status: "no-profile" } as const],
    ["wrong studio", { status: "ok", claimed: false, profile: { ...profile, tenantId: "coaching-studio" } } as const],
    ["different identity", { status: "ok", claimed: false, profile: { ...profile, id: "other" } } as const],
    ["superadmin", { status: "ok", claimed: false, profile: { ...profile, role: "superadmin" } } as const],
  ])("does not restore a role for %s", async (_label, result) => {
    const { deps, controller } = setup(async () => result);
    await controller.update("one");
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.ready).toHaveBeenCalledOnce();
  });

  it("fails closed on bootstrap errors and does not reload for token refresh", async () => {
    const bootstrap = vi.fn().mockRejectedValue(new Error("offline"));
    const { deps, controller } = setup(bootstrap);
    await controller.update("one");
    await controller.update("one");
    expect(bootstrap).toHaveBeenCalledOnce();
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.ready).toHaveBeenCalledOnce();
  });

  it("ignores an earlier studio response after sign-out", async () => {
    let resolve!: (value: SessionBootstrapResult) => void;
    const { deps, controller } = setup(() => new Promise((done) => { resolve = done; }));
    const pending = controller.update("one");
    await controller.update(null);
    resolve({ status: "ok", claimed: false, profile });
    await pending;
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.clearAll).toHaveBeenCalledOnce();
    expect(deps.pending).toHaveBeenLastCalledWith(true);
    expect(deps.ready).toHaveBeenCalledOnce();
  });

  it("does not unmount the login form when a signed-out user signs in", async () => {
    const { deps, controller } = setup(async () => ({ status: "no-profile" }));
    await controller.update(null);
    await controller.update("one");
    expect(deps.pending).toHaveBeenLastCalledWith(false);
  });

  it("discards results after the tenant layout unmounts", async () => {
    let resolve!: (value: SessionBootstrapResult) => void;
    const { deps, controller } = setup(() => new Promise((done) => { resolve = done; }));
    const pending = controller.update("one");
    controller.dispose();
    resolve({ status: "ok", claimed: false, profile });
    await pending;
    expect(deps.store).not.toHaveBeenCalled();
    expect(deps.ready).not.toHaveBeenCalled();
  });
});
