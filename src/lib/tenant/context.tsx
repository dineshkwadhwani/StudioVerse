"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { TenantConfig } from "@/types/tenant";
import { resolveTenant } from "./resolver";
import { auth, onAuthStateChanged } from "@/lib/auth/client";
import { createTenantSessionController } from "@/lib/auth/tenant-session";
import { bootstrapSession, clearActiveSession, clearStoredSession, storeSessionProfile } from "@/services/auth.service";

const TenantContext = createContext<TenantConfig | null>(null);

type TenantProviderProps = {
  children: React.ReactNode;
  /** Explicitly provided config (preferred from tenant layouts). Falls back to runtime resolution if omitted. */
  tenantConfig?: TenantConfig;
};

export function TenantProvider({ children, tenantConfig }: TenantProviderProps) {
  const tenant = tenantConfig ?? resolveTenant();
  const [readyTenant, setReadyTenant] = useState<string | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);

  useEffect(() => {
    const controller = createTenantSessionController({
      tenantId: tenant.id,
      bootstrap: (id) => bootstrapSession(id, false),
      clearActive: clearActiveSession,
      clearAll: clearStoredSession,
      store: storeSessionProfile,
      pending: (hadUser) => {
        if (hadUser) {
          setReadyTenant(null);
          setSessionEpoch((epoch) => epoch + 1);
        }
      },
      ready: () => setReadyTenant(tenant.id),
    });
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      void controller.update(user?.uid ?? null);
    });
    return () => {
      controller.dispose();
      unsubscribe();
    };
  }, [tenant.id]);

  return (
    <TenantContext.Provider value={tenant}>
      {readyTenant === tenant.id ? <React.Fragment key={sessionEpoch}>{children}</React.Fragment> : null}
    </TenantContext.Provider>
  );
}

export function useTenant(): TenantConfig {
  const tenant = useContext(TenantContext);
  if (!tenant) {
    throw new Error("Tenant context missing. Wrap this tree with TenantProvider.");
  }
  return tenant;
}