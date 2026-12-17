"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { normalizePhoneE164 } from "@/lib/phone";

import { getUserProfile } from "@/services/profile.service";
import { calculateEngagementIndex, type EngagementIndexResult } from "@/services/engagement-index.service";
import {
  createScopedManagedUser,
  getUserById,
  listManagedUsersForCompany,
  listManagedUsersForProfessional,
  listProfessionalsForCoachDropdown,
  lookupScopedUserByEmail,
  type ManagedUserRecord,
} from "@/services/manage-users.service";
import UsersBulkCreateDialog from "@/modules/users/components/UsersBulkCreateDialog";
import type { TenantConfig } from "@/types/tenant";
import ProfileDropdownMenu from "@/modules/app-shell/ProfileDropdownMenu";
import landingStyles from "@/modules/landing/pages/LandingPage.module.css";
import dashboardStyles from "@/modules/dashboard/pages/DashboardPage.module.css";
import styles from "./ManageUsersPage.module.css";
import { pluralize } from "@/lib/pluralize";
import { auth, onAuthStateChanged } from "@/lib/auth/client";
import { managedUserFeedback } from "@/modules/users/utils/managed-user-feedback";

type UserRole = "company" | "professional" | "individual" | "superadmin";

type CreatorProfile = {
  id: string;
  userId: string;
  role: UserRole;
  tenantId: string;
  fullName: string;
  companyName?: string;
  associatedCompanyId?: string;
};

function isUserRole(value: unknown): value is UserRole {
  return value === "company" || value === "professional" || value === "individual" || value === "superadmin";
}

function getRoleDisplayLabel(
  role: "company" | "professional" | "individual",
  tenantConfig: TenantConfig
): string {
  if (role === "company") {
    return tenantConfig.roles.company;
  }
  return role === "professional" ? tenantConfig.roles.professional : tenantConfig.roles.individual;
}

type ManageUsersPageProps = {
  tenantConfig: TenantConfig;
};

export default function ManageUsersPage({ tenantConfig }: ManageUsersPageProps) {
  const router = useRouter();
  const pathname = usePathname();
  const tenantId = tenantConfig.id;
  const basePath = `/${tenantId}`;

  const [role, setRole] = useState<UserRole>("individual");
  const [name, setName] = useState("User");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [warning, setWarning] = useState("");

  const [creator, setCreator] = useState<CreatorProfile | null>(null);
  const [users, setUsers] = useState<ManagedUserRecord[]>([]);
  const [coaches, setCoaches] = useState<ManagedUserRecord[]>([]);

  const [scopeFilter, setScopeFilter] = useState<"all" | "professional" | "individual">("all");
  const [targetUserType, setTargetUserType] = useState<"professional" | "individual">("individual");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneE164, setPhoneE164] = useState("");
  const [coachProfessionalId, setCoachProfessionalId] = useState("");
  const [searchingEmail, setSearchingEmail] = useState(false);
  const [emailLookupState, setEmailLookupState] = useState<"idle" | "found" | "not-found">("idle");
  const [emailLookupMessage, setEmailLookupMessage] = useState("");
  const [engagementIndices, setEngagementIndices] = useState<Record<string, EngagementIndexResult>>({});
  const [bulkCreateOpen, setBulkCreateOpen] = useState(false);

  useEffect(() => {
    const storedRoleRaw = sessionStorage.getItem("cs_role");
    const storedName = sessionStorage.getItem("cs_name");

    if (!isUserRole(storedRoleRaw)) {
      router.replace(basePath);
      return;
    }

    setRole(storedRoleRaw);
    setName(storedName ?? "User");

    if (storedRoleRaw === "individual") {
      router.replace(`${basePath}/dashboard`);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        router.replace(basePath);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const storedUid = sessionStorage.getItem("cs_uid");
        const storedProfileId = sessionStorage.getItem("cs_profile_id");
        const storedPhone = sessionStorage.getItem("cs_phone");

        const profile = await getUserProfile({
          userId: firebaseUser.uid,
          tenantId,
          phoneE164: storedPhone ?? undefined,
          profileId: storedProfileId ?? undefined,
        });

        if (!profile) {
          throw new Error("Unable to resolve your profile.");
        }

        const creatorDoc = await getUserById(firebaseUser.uid, tenantId);
        if (!creatorDoc) throw new Error("Unable to resolve your studio membership.");
        const creatorProfile: CreatorProfile = {
          id: creatorDoc.id,
          userId: creatorDoc.userId,
          role: creatorDoc.userType,
          tenantId,
          fullName: profile.fullName,
          companyName: creatorDoc.companyName,
          associatedCompanyId: creatorDoc.associatedCompanyId,
        };

        setCreator(creatorProfile);

        if (creatorDoc.userType === "company") {
          setTargetUserType("professional");
        }

        await loadManagedUsers(creatorProfile);
      } catch (loadError) {
        const message = loadError instanceof Error ? loadError.message : "Failed to load Manage Users.";
        setError(message);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [basePath, router, tenantId]);

  async function loadManagedUsers(currentCreator: CreatorProfile) {
    if (currentCreator.role === "company") {
      const managed = await listManagedUsersForCompany({
        tenantId: currentCreator.tenantId,
        companyId: currentCreator.id,
      });
      setUsers(managed);

      const professionals = await listProfessionalsForCoachDropdown({
        tenantId: currentCreator.tenantId,
        companyId: currentCreator.id,
      });
      setCoaches(professionals);
      return;
    }

    if (currentCreator.role === "professional") {
      const managed = await listManagedUsersForProfessional({
        tenantId: currentCreator.tenantId,
        professionalId: currentCreator.id,
      });
      setUsers(managed);
      setCoaches([]);
      return;
    }

    setUsers([]);
    setCoaches([]);
  }

  const filteredUsers = useMemo(() => {
    if (scopeFilter === "all") return users;
    return users.filter((u) => u.userType === scopeFilter);
  }, [users, scopeFilter]);

  const toolsLabel = tenantConfig.landingContent?.displayLabels?.tools ?? tenantConfig.labels.assessment;
  const brandSubtitle = "StudioVerse Platform";
  const isCoachingStudioRoute = pathname?.startsWith("/coaching-studio");
  const professionalLabel = isCoachingStudioRoute ? "Coach" : tenantConfig.roles.professional;
  const individualLabel = isCoachingStudioRoute ? "Coachee" : tenantConfig.roles.individual;
  const professionalLabelPlural = pluralize(professionalLabel);
  const individualLabelPlural = pluralize(individualLabel);

  const canCreateProfessional = creator?.role === "company";
  const showCoachDropdown = creator?.role === "company" && targetUserType === "individual";
  const detailsEnabled = emailLookupState === "not-found";
  const isAssociationMode = emailLookupState === "found";

  function resetEmailLookup() {
    setEmailLookupState("idle");
    setEmailLookupMessage("");
    setFirstName("");
    setLastName("");
    setPhoneE164("");
  }

  // Load engagement indices for superadmin users
  useEffect(() => {
    if (role !== "superadmin" || users.length === 0) {
      return;
    }

    const loadEngagementIndices = async () => {
      const newIndices: Record<string, EngagementIndexResult> = {};
      
      // Load engagement index for each user in parallel
      await Promise.all(
        users.map(async (user) => {
          try {
            const index = await calculateEngagementIndex(user.id);
            newIndices[user.id] = index;
          } catch (err) {
            // If engagement calculation fails, just skip it
            console.error(`Failed to calculate engagement index for user ${user.id}`, err);
          }
        })
      );

      setEngagementIndices(newIndices);
    };

    loadEngagementIndices();
  }, [role, users]);

  async function handleSearchByEmail() {
    setError("");
    setSuccess("");
    setWarning("");

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setSearchingEmail(true);
    try {
      const result = await lookupScopedUserByEmail({
        tenantId,
        targetUserType,
        email: normalizedEmail,
        coachProfessionalId: showCoachDropdown ? coachProfessionalId || undefined : undefined,
      });

      if (result.found) {
        const selectedLabel = targetUserType === "professional" ? professionalLabel : individualLabel;
        const foundFirst = result.user?.firstName?.trim() || "";
        const foundLast = result.user?.lastName?.trim() || "";
        const fallbackName = (result.user?.fullName || "").trim();
        const fallbackParts = fallbackName ? fallbackName.split(/\s+/) : [];
        const nextFirst = foundFirst || (fallbackParts[0] || "");
        const nextLast = foundLast || (fallbackParts.length > 1 ? fallbackParts.slice(1).join(" ") : "");

        setFirstName(nextFirst);
        setLastName(nextLast);
        setPhoneE164(result.user?.phoneE164 || "");
        setEmailLookupState("found");
        setEmailLookupMessage(`Found existing ${selectedLabel}, association will be created.`);
      } else {
        setFirstName("");
        setLastName("");
        setPhoneE164("");
        setEmailLookupState("not-found");
        const selectedLabel = targetUserType === "professional" ? professionalLabel : individualLabel;
        setEmailLookupMessage(`${selectedLabel} not found, please enter the details.`);
      }
    } catch (lookupError) {
      const message = lookupError instanceof Error ? lookupError.message : "Email lookup failed.";
      setError(message);
      setEmailLookupState("idle");
      setEmailLookupMessage("");
    } finally {
      setSearchingEmail(false);
    }
  }

  async function handleCreateUser() {
    if (!creator) return;

    setError("");
    setSuccess("");
    setWarning("");

    const normalizedFirstName = firstName.trim();
    const normalizedLastName = lastName.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = normalizePhoneE164(phoneE164);

    if (emailLookupState === "not-found" && !normalizedPhone) {
      setError("Phone number is required.");
      return;
    }

    if (emailLookupState === "idle") {
      setError("Please click Search by Email before creating this user.");
      return;
    }

    if (emailLookupState === "not-found") {
      if (!normalizedFirstName || !normalizedLastName || !normalizedEmail) {
        setError("First name, last name, and email are required when no existing user is found.");
        return;
      }
    }

    if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    if (creator.role === "professional" && targetUserType !== "individual") {
      setError(`${professionalLabel} can create only ${individualLabel} users. [page creator.role=${creator.role} target=${targetUserType}]`);
      return;
    }

    setSaving(true);
    try {
      const result = await createScopedManagedUser({
        tenantId,
        targetUserType,
        firstName: normalizedFirstName,
        lastName: normalizedLastName,
        email: normalizedEmail,
        phoneE164: normalizedPhone,
        coachProfessionalId: showCoachDropdown ? coachProfessionalId || undefined : undefined,
      });

      setFirstName("");
      setLastName("");
      setEmail("");
      setPhoneE164("");
      setCoachProfessionalId("");
      setEmailLookupState("idle");
      setEmailLookupMessage("");
      const roleLabel = getRoleDisplayLabel(targetUserType, tenantConfig);
      const feedback = managedUserFeedback(result, roleLabel);
      setSuccess(feedback.success);
      setWarning(feedback.warning);

      try {
        await loadManagedUsers(creator);
      } catch {
        setWarning((current) => `${current ? `${current} ` : ""}The user list could not be refreshed.`);
      }
    } catch (createError) {
      const message = createError instanceof Error ? createError.message : "Failed to create user.";
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <div className={styles.card}>Loading Manage Users...</div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.toolbar}>
        <Link href={basePath} className={landingStyles.brand}>
          <Image src={tenantConfig.theme.logo} alt={`${tenantConfig.name} logo`} width={76} height={40} className={landingStyles.logo} />
          <div className={landingStyles.brandText}>
            <span className={landingStyles.brandTitle}>{tenantConfig.name}</span>
            <span className={landingStyles.brandSubtitle}>{brandSubtitle}</span>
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

      <div className={styles.shell}>
        <div className={styles.grid}>
          <section className={styles.card}>
            <h1 className={styles.title}>Manage Users</h1>
            <p className={styles.subtitle}>
              {creator?.role === "company"
                ? `Create and manage ${professionalLabelPlural} and ${individualLabelPlural} in your company scope.`
                : `Create and manage ${individualLabelPlural} associated with your ${professionalLabel} scope.`}
            </p>

            <div className={styles.field}>
              <label className={styles.label}>Create User Type</label>
              <select
                className={styles.select}
                value={targetUserType}
                disabled={searchingEmail || saving}
                onChange={(event) => {
                  setTargetUserType(event.target.value as "professional" | "individual");
                  resetEmailLookup();
                  setEmail("");
                }}
              >
                {canCreateProfessional ? <option value="professional">{professionalLabel}</option> : null}
                <option value="individual">{individualLabel}</option>
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="managed-user-email">Email Address</label>
              <input
                id="managed-user-email"
                className={styles.input}
                value={email}
                type="email"
                placeholder="name@example.com"
                disabled={searchingEmail || saving}
                onChange={(event) => {
                  setEmail(event.target.value);
                  resetEmailLookup();
                }}
              />
            </div>

            <div className={styles.actions}>
              <button type="button" className={styles.searchButton} onClick={handleSearchByEmail} disabled={searchingEmail || saving || !email.trim()}>
                {searchingEmail ? "Searching..." : "Search by Email"}
              </button>
            </div>

            {emailLookupState !== "idle" && emailLookupMessage ? (
              <p className={emailLookupState === "found" ? styles.lookupFound : styles.lookupInfo}>{emailLookupMessage}</p>
            ) : null}

            <div className={styles.field}>
              <label className={styles.label}>First Name</label>
              <input className={styles.input} value={firstName} onChange={(event) => setFirstName(event.target.value)} disabled={!detailsEnabled} />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Last Name</label>
              <input className={styles.input} value={lastName} onChange={(event) => setLastName(event.target.value)} disabled={!detailsEnabled} />
            </div>

            {showCoachDropdown ? (
              <div className={styles.field}>
                <label className={styles.label}>{`${professionalLabel} (Optional)`}</label>
                <select
                  className={styles.select}
                  value={coachProfessionalId}
                  onChange={(event) => setCoachProfessionalId(event.target.value)}
                >
                  <option value="">Unassigned</option>
                  {coaches.map((coach) => (
                    <option key={coach.id} value={coach.id}>{coach.fullName}</option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className={styles.field}>
              <label className={styles.label} htmlFor="managed-user-phone">Phone Number</label>
              <input id="managed-user-phone" className={styles.input} value={phoneE164} onChange={(event) => setPhoneE164(event.target.value)} placeholder="+91..." disabled={!detailsEnabled} />
            </div>

            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={handleCreateUser} disabled={saving}>
                {saving ? "Creating..." : isAssociationMode ? "Create Association" : "Create User"}
              </button>
              <button
                type="button"
                className={styles.searchButton}
                onClick={() => setBulkCreateOpen(true)}
                disabled={saving}
              >
                Bulk Create
              </button>
            </div>

            {error ? <p className={styles.error}>{error}</p> : null}
            {success ? <p className={styles.success}>{success}</p> : null}
            {warning ? <p className={styles.warning} role="status">{warning}</p> : null}
          </section>

          <section className={styles.card}>
            <h2 className={styles.title}>Users In Scope</h2>
            <p className={styles.subtitle}>
              {creator?.role === "company"
                ? `View ${professionalLabelPlural} and ${individualLabelPlural} available in your company scope.`
                : `View ${individualLabelPlural} currently associated with your ${professionalLabel} scope.`}
            </p>

            {creator?.role === "company" && (
              <div className={styles.scopeFilterRow}>
                {(["all", "professional", "individual"] as const).map((option) => (
                  <label key={option} className={styles.scopeFilterLabel}>
                    <input
                      type="radio"
                      name="scopeFilter"
                      value={option}
                      checked={scopeFilter === option}
                      onChange={() => setScopeFilter(option)}
                      className={styles.scopeFilterRadio}
                    />
                    {option === "all" ? "All" : option === "professional" ? `${professionalLabel}${professionalLabel.endsWith("ch") ? "es" : "s"}` : `${individualLabel}${individualLabel.endsWith("ch") ? "es" : "s"}`}
                  </label>
                ))}
              </div>
            )}

            {filteredUsers.length === 0 ? (
              <p className={styles.empty}>No users found in your scope yet.</p>
            ) : (
              <div className={styles.usersList}>
                {filteredUsers.map((user) => {
                  const engagementIndex = engagementIndices[user.id];
                  return (
                    <article key={user.id} className={styles.userRow}>
                      <p className={styles.userName}>
                        {user.fullName}
                        {user.isPending ? (
                          <span style={{ marginLeft: 8, padding: "2px 8px", borderRadius: 4, background: "#fef3c7", color: "#92400e", fontSize: 12, fontWeight: 500 }}>
                            Invited
                          </span>
                        ) : null}
                      </p>
                      <p className={styles.userMeta}>Type: {getRoleDisplayLabel(user.userType, tenantConfig)}</p>
                      <p className={styles.userMeta}>{user.email}</p>
                      <p className={styles.userMeta}>{user.phoneE164}</p>
                      {creator?.role === "company" && user.userType === "individual" ? (
                        <p className={styles.userMeta}>
                          {`${professionalLabel}: ${coaches.find((coach) => coach.id === user.associatedProfessionalId)?.fullName || "Unassigned"}`}
                        </p>
                      ) : null}
                      {role === "superadmin" && engagementIndex ? (
                        <p className={styles.userMeta}>
                          {`Engagement: ${engagementIndex.tier === "active-user" ? "🟢 Active" : engagementIndex.tier === "moderate-user" ? "🟡 Moderate" : "⚪ Occasional"} (${engagementIndex.score} points)`}
                        </p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
      {bulkCreateOpen && creator ? (
        <UsersBulkCreateDialog
          tenantId={tenantId}
          targetUserType={targetUserType}
          userTypeLabel={getRoleDisplayLabel(targetUserType, tenantConfig)}
          coachLabel={showCoachDropdown ? professionalLabel : undefined}
          coachProfessionalId={showCoachDropdown ? coachProfessionalId || undefined : undefined}
          coachName={showCoachDropdown
            ? coaches.find((coach) => coach.id === coachProfessionalId)?.fullName
            : undefined}
          onClose={() => setBulkCreateOpen(false)}
          onImported={async () => loadManagedUsers(creator)}
        />
      ) : null}
    </main>
  );
}
