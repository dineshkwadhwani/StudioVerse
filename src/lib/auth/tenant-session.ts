import { isRegisterableRole, type SessionBootstrapResult, type SessionProfile } from "@/lib/auth/types";

type Dependencies = {
  tenantId: string;
  bootstrap: (tenantId: string) => Promise<SessionBootstrapResult>;
  clearActive: () => void;
  clearAll: () => void;
  store: (profile: SessionProfile) => void;
  pending: (hadUser: boolean) => void;
  ready: () => void;
};

// Coordinates identity changes and ignores responses from an obsolete tenant or user.
export function createTenantSessionController(deps: Dependencies) {
  let currentUser: string | null | undefined;
  let generation = 0;
  let disposed = false;

  async function update(userId: string | null): Promise<void> {
    if (disposed || currentUser === userId) return;
    const hadUser = typeof currentUser === "string";
    currentUser = userId;
    const request = ++generation;
    deps.clearActive();
    deps.pending(hadUser);
    if (!userId) {
      deps.clearAll();
      deps.ready();
      return;
    }
    try {
      const result = await deps.bootstrap(deps.tenantId);
      if (disposed || request !== generation) return;
      if (result.status === "ok" && result.profile.id === userId &&
          result.profile.tenantId === deps.tenantId && isRegisterableRole(result.profile.role)) {
        deps.store(result.profile);
      }
    } catch {
      // Fail closed; the studio can still show its sign-in page.
    } finally {
      if (!disposed && request === generation) deps.ready();
    }
  }

  return {
    update,
    dispose() {
      disposed = true;
      generation++;
    },
  };
}
