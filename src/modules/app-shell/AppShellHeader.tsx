"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { StudioUserRole } from "@/modules/activities/config/menuConfig";
import ProfileDropdownMenu from "@/modules/app-shell/ProfileDropdownMenu";
import type { TenantConfig } from "@/types/tenant";
import landingStyles from "@/modules/landing/pages/LandingPage.module.css";
import dashboardStyles from "@/modules/dashboard/pages/DashboardPage.module.css";
import { auth, onAuthStateChanged } from "@/lib/auth/client";
import { bootstrapSession, storeSessionProfile } from "@/services/auth.service";

type Props = {
  tenantConfig: TenantConfig;
  role: StudioUserRole | null;
  name: string;
};

export default function AppShellHeader({ tenantConfig, role, name }: Props) {
  const tenantId = tenantConfig.id;
  const basePath = `/${tenantId}`;

  const toolsLabel = tenantConfig.landingContent?.displayLabels?.tools ?? tenantConfig.labels.assessment;

  return (
    <header className={landingStyles.header} style={{ position: "sticky", top: 0, zIndex: 20 }}>
      <Link href={basePath} className={landingStyles.brand}>
        <Image
          src={tenantConfig.theme.logo}
          alt={`${tenantConfig.name} logo`}
          width={76}
          height={40}
          className={landingStyles.logo}
        />
        <div className={landingStyles.brandText}>
          <span className={landingStyles.brandTitle}>{tenantConfig.name}</span>
          <span className={landingStyles.brandSubtitle}>StudioVerse Platform</span>
        </div>
      </Link>
      <div className={dashboardStyles.rightControls}>
        <nav className={landingStyles.desktopNav}>
          <Link href={`${basePath}/tools`} className={landingStyles.navLink}>{toolsLabel}</Link>
          <Link href={`${basePath}/programs`} className={landingStyles.navLink}>Programs</Link>
          <Link href={`${basePath}/events`} className={landingStyles.navLink}>Events</Link>
        </nav>
        <ProfileDropdownMenu
          role={role}
          tenantId={tenantId}
          name={name}
          basePath={basePath}
          roleLabels={{
            company: tenantConfig.roles.company,
            professional: tenantConfig.roles.professional,
            individual: tenantConfig.roles.individual,
          }}
        />
      </div>
    </header>
  );
}

export type AuthedSession = {
  uid: string;
  profileId: string;
  role: StudioUserRole;
  name: string;
  email: string;
  associatedCompanyId?: string;
  associatedProfessionalId?: string;
};

export function isStudioUserRole(value: unknown): value is StudioUserRole {
  return value === "company" || value === "professional" || value === "individual";
}

// Convenience hook: gates on auth + resolves the session info needed by the
// authenticated app-shell pages. Returns `null` while loading, redirects to
// the tenant landing page when not signed in.
export function useAuthedSession(args: { tenantConfig: TenantConfig }): {
  session: AuthedSession | null;
  loading: boolean;
  error: string;
} {
  const { tenantConfig } = args;
  const router = useRouter();
  const tenantId = tenantConfig.id;
  const basePath = `/${tenantId}`;

  const [session, setSession] = useState<AuthedSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let sequence = 0;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      const currentSequence = ++sequence;
      if (!firebaseUser) {
        router.replace(basePath);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const result = await bootstrapSession(tenantId, false);
        if (!active || currentSequence !== sequence) return;
        if (result.status !== "ok" || result.profile.id !== firebaseUser.uid || !isStudioUserRole(result.profile.role)) {
          router.replace(basePath);
          return;
        }
        const membershipProfile = result.profile;
        const role = membershipProfile.role as StudioUserRole;
        storeSessionProfile(membershipProfile);
        const { getUserProfile } = await import("@/services/profile.service");
        const profile = await getUserProfile({
          userId: firebaseUser.uid,
          tenantId,
          phoneE164: membershipProfile.phone || undefined,
          profileId: membershipProfile.id,
        });
        if (!profile) throw new Error("Unable to resolve your profile.");
        if (!active || currentSequence !== sequence) return;

        setSession({
          uid: firebaseUser.uid,
          profileId: profile.id,
          role,
          name: profile.fullName || membershipProfile.name,
          email: profile.email || firebaseUser.email || "",
          associatedCompanyId: membershipProfile.associatedCompanyId,
          associatedProfessionalId: membershipProfile.associatedProfessionalId,
        });
      } catch (loadError) {
        if (active && currentSequence === sequence) setError(loadError instanceof Error ? loadError.message : "Failed to load profile.");
      } finally {
        if (active && currentSequence === sequence) setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [basePath, router, tenantId]);

  return { session, loading, error };
}
