"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { auth, onAuthStateChanged, signOut, type AuthUser } from "@/lib/auth/client";
import {
  bootstrapSession,
  currentUserHasPassword,
  isValidEmail,
  sendEmailOtp,
  setUserPassword,
  signInWithPassword,
  validateNewPassword,
  verifyEmailOtp,
} from "@/services/auth.service";
import {
  Timestamp,
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "@/lib/db/firestore";
import { getDownloadURL, ref, uploadBytes } from "@/lib/db/storage";
import { db, storage } from "@/services/firebase";
import { normalizePhone } from "./masterData";
import ProgramsSection from "./ProgramsSection";
import EventsSection from "./EventsSection";
import AssessmentsSection from "./AssessmentsSection";
import ResourcesSection from "./ResourcesSection";
import ManageCoinsSection from "./ManageCoinsSection";
import PromotionPackagesSection from "./PromotionPackagesSection";
import PromotionRequestsSection from "./PromotionRequestsSection";
import ManageOrdersSection from "./ManageOrdersSection";
import { listAllCoinOrders } from "@/services/coinOrders.service";
import { calculateEngagementIndex, type EngagementIndexResult } from "@/services/engagement-index.service";
import { listPromotionRequests } from "@/services/programPromotionRequests.service";
import { listPendingBotHeroRequests } from "@/services/botHero.service";
import { listListingRequests } from "@/services/listingRequests.service";
import { listAllReferrals, sendReferralReminders } from "@/services/referral.service";
import { createInvitation, findPendingInvitationByPhone } from "@/services/invitations.service";
import type { InvitationUserType } from "@/types/invitation";
import { getTenantMailConfig, sendInvitationEmail } from "@/services/mail.service";
import { getTenantConfigById } from "@/tenants";
import { backfillTenantTreasuryWallets, buildWalletId, getTenantRegistrationFreeCoins, listWalletSummary } from "@/services/wallet.service";
import { getPlatformAssignmentsForAssigner } from "@/services/assignment.service";
import type { AssignmentRecord } from "@/types/assignment";
import type { ReferredType, ReferralRecord, ReferralStatus } from "@/types/referral";
import type { WalletUserType } from "@/types/wallet";
import { useClickOutside } from "@/hooks/useClickOutside";
import styles from "./SuperAdminPortal.module.css";
import ManageEarningPackagesPage from "./ManageEarningPackagesPage";
import ManageCategoriesPage from "./ManageCategoriesPage";
import SeedDataPage from "./SeedDataPage";
import ApproveRequestsPage from "./ApproveRequestsPage";
import LogsPage from "./LogsPage";
import ManageNotificationsSection from "./ManageNotificationsSection";
import AssignActivitiesPage from "@/modules/activities/pages/AssignActivitiesPage";
import { COMPETENCY_TEMPLATES } from "@/config/competency-templates";
import { seedCompetencies } from "@/services/competencies.service";
import { listCompetencyFrameworksForTenant } from "@/services/tenant-competency.service";
import type { CompetencyRecord } from "@/types/competency";
import { createSuperadminUser, listAdminUserMemberships, mapAdminMembershipDirectory, updateAdminUserMembership } from "@/services/admin-users.service";

type MenuKey =
  | "dashboard"
  | "profile"
  | "users"
  | "tenants"
  | "tools"
  | "programs"
  | "events"
  | "resources"
  | "categories"
  | "coins"
  | "referrals"
  | "activities"
  | "earning-packages"
  | "orders"
  | "approve-requests"
  | "logs"
  | "notifications"
  | "seed-data";

type SuperAdminActivitiesTab = "my-activities" | "assign-activity" | "assigned-activities";

type AppUserType = "superadmin" | "company" | "professional" | "individual";
type UsersFilter = "all" | AppUserType;
type Status = "active" | "inactive";

type AppUser = {
  id: string;
  uid?: string;
  fullName: string;
  email: string;
  phoneE164: string;
  userType: AppUserType;
  status: Status;
  tenantId?: string;
  companyName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  isInvitation?: boolean;
  invitationId?: string;
  associatedCompanyId?: string | null;
  associatedProfessionalId?: string | null;
  userUpdatedAt?: string;
  membershipUpdatedAt?: string;
};

type TenantRecord = {
  id: string;
  tenantId: string;
  tenantName: string;
  domainName: string;
  rootContext: string;
  status: Status;
  landingConfig?: {
    sections?: { programs: boolean; tools: boolean; events: boolean };
    carouselItemLimits?: { programs: number; tools: number; events: number };
    displayLabels?: { programs?: string; tools?: string; events?: string };
    sectionIntros?: { programs?: string; tools?: string; events?: string };
  };
  walletConfig?: {
    superAdminOpeningCoins?: number;
    registrationFreeCoins?: number;
    referralFreeCoins?: number;
    cashout?: {
      creditCost?: number;
      cashbackPercentage?: number;
      minimumCredits?: number;
    };
  };
  mailConfig?: {
    enabled?: boolean;
    fromEmail?: string;
    fromName?: string;
  };
  botConfig?: {
    visible?: boolean;
    studioBotEnabled?: boolean;
    professionalBotEnabled?: boolean;
    personaName?: string;
      personaAvatar?: string;
    messageCap?: number;
  };
  leadConfig?: {
    enableCompanyLead?: boolean;
    enableCoachLead?: boolean;
    enableIndividualLead?: boolean;
    companyLeadFee?: number;
    coachLeadFee?: number;
    individualLeadFee?: number;
  };
  searchConfig?: {
    enabled?: boolean;
    programs?: boolean;
    assessments?: boolean;
    events?: boolean;
    professional?: boolean;
    individual?: boolean;
    company?: boolean;
  };
  developmentConfig?: {
    enabled?: boolean;
    freePlans?: number;
    costPerPlanCredits?: number;
  };
  referralConfig?: {
    enableReferrals?: boolean;
  };
  competencyFramework?: {
    competencyId?: string;
    competencyName?: string;
  };
  activationChecklist?: {
    mailConfigReady?: boolean;
    walletConfigReady?: boolean;
    botConfigReady?: boolean;
    contentPublished?: boolean;
    completed?: boolean;
    updatedBy?: string;
    updatedAt?: Timestamp;
  };
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
};

type UserFormState = {
  id?: string;
  fullName: string;
  email: string;
  phoneE164: string;
  userType: AppUserType;
  status: Status;
  tenantId: string;
  companyName: string;
  associatedCompanyId: string;
  associatedProfessionalId: string;
  userUpdatedAt: string;
  membershipUpdatedAt: string;
  originalFullName: string;
  originalPhone: string;
};

type TenantLandingFormState = {
  sectionPrograms: boolean;
  sectionTools: boolean;
  sectionEvents: boolean;
  carouselPrograms: number;
  carouselTools: number;
  carouselEvents: number;
  labelPrograms: string;
  labelTools: string;
  labelEvents: string;
  introPrograms: string;
  introTools: string;
  introEvents: string;
};

type TenantWalletFormState = {
  superAdminOpeningCoins: number;
  registrationFreeCoins: number;
  referralFreeCoins: number;
  cashoutCreditCost: number;
  cashoutCashbackPercentage: number;
  cashoutMinimumCredits: number;
};

type TenantMailFormState = {
  enabled: boolean;
  fromEmail: string;
  fromName: string;
};

type TenantBotFormState = {
  visible: boolean;
  studioBotEnabled: boolean;
  professionalBotEnabled: boolean;
  personaName: string;
    personaAvatar: string;
  messageCap: number;
};

type TenantLeadFormState = {
  enableCompanyLead: boolean;
  enableCoachLead: boolean;
  enableIndividualLead: boolean;
  companyLeadFee: number;
  coachLeadFee: number;
  individualLeadFee: number;
};

type TenantSearchFormState = {
  enabled: boolean;
  programs: boolean;
  assessments: boolean;
  events: boolean;
  professional: boolean;
  individual: boolean;
  company: boolean;
};

type TenantDevelopmentFormState = {
  enabled: boolean;
  freePlans: number;
  costPerPlanCredits: number;
};

type TenantFormState = {
  tenantId: string;
  tenantName: string;
  domainName: string;
  rootContext: string;
  status: Status;
  competencyFramework: {
    competencyId: string;
    competencyName: string;
  };
  landingConfig: TenantLandingFormState;
  walletConfig: TenantWalletFormState;
  mailConfig: TenantMailFormState;
  botConfig: TenantBotFormState;
  leadConfig: TenantLeadFormState;
  searchConfig: TenantSearchFormState;
  developmentConfig: TenantDevelopmentFormState;
  referralConfig: {
    enableReferrals: boolean;
  };
  activationChecklist: {
    mailConfigReady: boolean;
    walletConfigReady: boolean;
    botConfigReady: boolean;
    contentPublished: boolean;
  };
};

type DashboardStats = {
  tenants: number;
  programs: number;
  assessments: number;
  events: number;
  programsCompleted: number;
  programsAssigned: number;
  assessmentsCompleted: number;
  assessmentsAssigned: number;
  totalActivitiesCompleted: number;
  totalActivitiesAssigned: number;
  totalIssuedCoins: number;
  totalUtilizedCoins: number;
  companies: number;
  professionals: number;
  individuals: number;
  referralsMade: number;
  referralsJoined: number;
  pendingCashoutRequests: number;
  totalCashoutRequests: number;
  pendingPromotionRequests: number;
  pendingBotHeroRequests: number;
  pendingListingRequests: number;
  pendingApprovalItems: number;
  guestsJoined: number;
  guestsTotal: number;
  creditsPurchased: number;
  creditsPurchasedOrders: number;
  cashoutCredits: number;
};

type ReferralRoleFilter = "all" | "company" | "professional" | "individual";
type ReferralTypeFilter = "all" | ReferredType;
type ReferralStatusFilter = "all" | ReferralStatus;
type TenantManageView = "tenants" | "checklist";

const MENU_ITEMS: { key: MenuKey; label: string }[] = [
  { key: "dashboard", label: "Dashboard" },
  { key: "profile", label: "Update Profile" },
  { key: "users", label: "Users" },
  { key: "tenants", label: "Tenants" },
  { key: "resources", label: "Resources" },
  { key: "categories", label: "Categories" },
  { key: "coins", label: "Wallet" },
  { key: "orders", label: "Orders" },
  { key: "referrals", label: "References" },
  { key: "activities", label: "Activities" },
  { key: "earning-packages", label: "Earning Packages" },
  { key: "approve-requests", label: "Approve Requests" },
  { key: "notifications", label: "Notifications" },
  { key: "logs", label: "Logs" },
  { key: "seed-data", label: "Seed Data" },
];

const MENU_GROUPS: Array<{ key: string; label: string; itemKeys: MenuKey[] }> = [
  {
    key: "my-account",
    label: "My Account",
    itemKeys: ["dashboard", "profile", "coins", "referrals"],
  },
  {
    key: "manage",
    label: "Manage",
    itemKeys: [
      "users",
      "tenants",
      "resources",
      "categories",
      "notifications",
      "earning-packages",
      "orders",
    ],
  },
  {
    key: "actions",
    label: "Actions",
    itemKeys: ["activities", "approve-requests", "logs"],
  },
  {
    key: "setup",
    label: "Setup",
    itemKeys: ["seed-data"],
  },
];

function formatAssignedAt(value: AssignmentRecord["createdAt"]): string {
  if (!value || !("toDate" in value) || typeof value.toDate !== "function") {
    return "-";
  }

  return value.toDate().toLocaleString();
}

function getUsersFilterLabel(value: UsersFilter): string {
  if (value === "all") return "All";
  if (value === "superadmin") return "Super Admin";
  if (value === "company") return "Company";
  if (value === "professional") return "Professional";
  return "Individual";
}

const EMPTY_USER_FORM: UserFormState = {
  fullName: "",
  email: "",
  phoneE164: "",
  userType: "individual",
  status: "active",
  tenantId: "",
  companyName: "",
  associatedCompanyId: "",
  associatedProfessionalId: "",
  userUpdatedAt: "",
  membershipUpdatedAt: "",
  originalFullName: "",
  originalPhone: "",
};

const EMPTY_TENANT_FORM: TenantFormState = {
  tenantId: "",
  tenantName: "",
  domainName: "",
  rootContext: "",
  status: "inactive",
  competencyFramework: {
    competencyId: "",
    competencyName: "",
  },
  landingConfig: {
    sectionPrograms: true,
    sectionTools: true,
    sectionEvents: true,
    carouselPrograms: 8,
    carouselTools: 8,
    carouselEvents: 8,
    labelPrograms: "Programs",
    labelTools: "Tools",
    labelEvents: "Events",
    introPrograms: "Each programme pairs a clear commercial use case with a polished learner experience.",
    introTools: "Every tool supports stronger diagnostics, better reporting, and premium client journeys.",
    introEvents: "From roundtables to showcases, each event is designed for practical outcomes.",
  },
  walletConfig: {
    superAdminOpeningCoins: 100000,
    registrationFreeCoins: 10,
    referralFreeCoins: 5,
    cashoutCreditCost: 25,
    cashoutCashbackPercentage: 80,
    cashoutMinimumCredits: 40,
  },
  mailConfig: {
    enabled: false,
    fromEmail: "",
    fromName: "",
  },
  botConfig: {
    visible: false,
    studioBotEnabled: false,
    professionalBotEnabled: false,
    personaName: "",
      personaAvatar: "",
    messageCap: 5,
  },
  leadConfig: {
    enableCompanyLead: false,
    enableCoachLead: false,
    enableIndividualLead: false,
    companyLeadFee: 0,
    coachLeadFee: 0,
    individualLeadFee: 0,
  },
  searchConfig: {
    enabled: false,
    programs: false,
    assessments: false,
    events: false,
    professional: false,
    individual: false,
    company: false,
  },
  developmentConfig: {
    enabled: false,
    freePlans: 1,
    costPerPlanCredits: 0,
  },
  referralConfig: {
    enableReferrals: true,
  },
  activationChecklist: {
    mailConfigReady: false,
    walletConfigReady: false,
    botConfigReady: false,
    contentPublished: false,
  },
};

function isChecklistComplete(checklist: TenantFormState["activationChecklist"]): boolean {
  return (
    checklist.mailConfigReady
    && checklist.walletConfigReady
    && checklist.botConfigReady
    && checklist.contentPublished
  );
}

function isRecordInTenantScope(data: Record<string, unknown>, tenantId: string): boolean {
  const directTenantId = String(data.tenantId ?? "").trim();
  if (directTenantId === tenantId) {
    return true;
  }

  const scopedTenants = Array.isArray(data.tenantIds)
    ? data.tenantIds.map((item) => String(item).trim()).filter(Boolean)
    : [];

  return scopedTenants.includes(tenantId);
}

function toSafeNumber(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : NaN;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function toActivationChecklist(target?: TenantRecord): TenantFormState["activationChecklist"] {
  return {
    mailConfigReady: target?.activationChecklist?.mailConfigReady ?? false,
    walletConfigReady: target?.activationChecklist?.walletConfigReady ?? false,
    botConfigReady: target?.activationChecklist?.botConfigReady ?? false,
    contentPublished: target?.activationChecklist?.contentPublished ?? false,
  };
}

const EMPTY_DASHBOARD_STATS: DashboardStats = {
  tenants: 0,
  programs: 0,
  assessments: 0,
  events: 0,
  programsCompleted: 0,
  programsAssigned: 0,
  assessmentsCompleted: 0,
  assessmentsAssigned: 0,
  totalActivitiesCompleted: 0,
  totalActivitiesAssigned: 0,
  totalIssuedCoins: 0,
  totalUtilizedCoins: 0,
  companies: 0,
  professionals: 0,
  individuals: 0,
  referralsMade: 0,
  referralsJoined: 0,
  pendingCashoutRequests: 0,
  totalCashoutRequests: 0,
  pendingPromotionRequests: 0,
  pendingBotHeroRequests: 0,
  pendingListingRequests: 0,
  pendingApprovalItems: 0,
  guestsJoined: 0,
  guestsTotal: 0,
  creditsPurchased: 0,
  creditsPurchasedOrders: 0,
  cashoutCredits: 0,
};

async function ensureSuperadminProfile(authUser: AuthUser): Promise<AppUser> {
  const result = await bootstrapSession("platform");
  if (result.status !== "ok" || result.profile.role !== "superadmin") {
    throw new Error("No active superadmin registration found for this email.");
  }

  return {
    id: authUser.uid,
    uid: authUser.uid,
    fullName: result.profile.name,
    email: result.profile.email,
    phoneE164: result.profile.phone,
    userType: "superadmin",
    status: "active",
    tenantId: result.profile.tenantId,
  };
}

export default function SuperAdminPortal() {
  const [loginEmail, setLoginEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [resetPassword, setResetPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<AppUser | null>(null);
  const [authError, setAuthError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [botAvatarUploadBusy, setBotAvatarUploadBusy] = useState(false);
  const [botAvatarFileName, setBotAvatarFileName] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<MenuKey>("dashboard");
  const [activitiesTab, setActivitiesTab] = useState<SuperAdminActivitiesTab>("my-activities");
  const [approvalTab, setApprovalTab] = useState<"promotion" | "cashout" | "listing" | "bot-hero">("promotion");
  const [promotionRequestsTenantId, setPromotionRequestsTenantId] = useState<string>("");
  const [dashboardStats, setDashboardStats] = useState<DashboardStats>(EMPTY_DASHBOARD_STATS);
  const [selectedDashboardTenant, setSelectedDashboardTenant] = useState<string>("");
  const [selectedAssignTenant, setSelectedAssignTenant] = useState<string>("");

  const [usersFilter, setUsersFilter] = useState<UsersFilter>("all");
  const [users, setUsers] = useState<AppUser[]>([]);
  const [engagementIndices, setEngagementIndices] = useState<Record<string, EngagementIndexResult>>({});
  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [assignedActivities, setAssignedActivities] = useState<AssignmentRecord[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [referralRoleFilter, setReferralRoleFilter] = useState<ReferralRoleFilter>("all");
  const [referralTypeFilter, setReferralTypeFilter] = useState<ReferralTypeFilter>("all");
  const [referralStatusFilter, setReferralStatusFilter] = useState<ReferralStatusFilter>("all");
  const [referralTenantFilter, setReferralTenantFilter] = useState<string>("all");
  const [selectedReferralIds, setSelectedReferralIds] = useState<string[]>([]);

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [tenantModalOpen, setTenantModalOpen] = useState(false);
  const [userForm, setUserForm] = useState<UserFormState>(EMPTY_USER_FORM);
  const [tenantForm, setTenantForm] = useState<TenantFormState>(EMPTY_TENANT_FORM);
  const [tenantCompetencyFrameworks, setTenantCompetencyFrameworks] = useState<CompetencyRecord[]>([]);
  const selectedTenantFramework = tenantCompetencyFrameworks.find(
    (framework) => framework.id === tenantForm.competencyFramework.competencyId,
  );
  const [frameworksSeeded, setFrameworksSeeded] = useState(false);
  const [tenantManageView, setTenantManageView] = useState<TenantManageView>("tenants");
  const [selectedChecklistTenantId, setSelectedChecklistTenantId] = useState<string>("");
  const [checklistForm, setChecklistForm] = useState<TenantFormState["activationChecklist"]>(toActivationChecklist());
  const [checklistAutoLoading, setChecklistAutoLoading] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, () => setMenuOpen(false), menuOpen);

  useEffect(() => {
    async function loadTenantCompetencyFrameworks(): Promise<void> {
      const tenantId = tenantForm.tenantId.trim().toLowerCase();
      if (!tenantModalOpen) {
        setTenantCompetencyFrameworks([]);
        setFrameworksSeeded(false);
        return;
      }

      // Standard frameworks are offered until the tenant has its own; ids are re-keyed to the tenant on save.
      const templateOptions = COMPETENCY_TEMPLATES.map((template) => ({
        id: `${tenantId}__${template.id}`,
        tenantId,
        name: template.name,
        sortOrder: template.sortOrder,
        levels: template.levels,
      }));

      if (!tenantId) {
        setFrameworksSeeded(false);
        setTenantCompetencyFrameworks(templateOptions);
        return;
      }

      try {
        const frameworks = await listCompetencyFrameworksForTenant(tenantId);
        setFrameworksSeeded(frameworks.length > 0);
        setTenantCompetencyFrameworks(frameworks.length > 0 ? frameworks : templateOptions);
      } catch (loadError) {
        console.error("Failed to load competency frameworks:", loadError);
        setTenantCompetencyFrameworks(templateOptions);
        setFrameworksSeeded(false);
      }
    }

    void loadTenantCompetencyFrameworks();
  }, [tenantForm.tenantId, tenantModalOpen]);

  useEffect(() => {
    if (selectedAssignTenant || tenants.length === 0) {
      return;
    }

    const firstTenant = tenants[0]?.tenantId?.trim() ?? "";
    if (firstTenant) {
      setSelectedAssignTenant(firstTenant);
    }
  }, [tenants, selectedAssignTenant]);

  const userInitials = useMemo(() => {
    if (!profile?.fullName) {
      return "SA";
    }

    const parts = profile.fullName
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (parts.length === 0) {
      return "SA";
    }

    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }

    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }, [profile?.fullName]);

  const filteredUsers = useMemo(() => {
    if (usersFilter === "all") {
      return users;
    }

    return users.filter((entry) => entry.userType === usersFilter);
  }, [users, usersFilter]);

  useEffect(() => {
    const individuals = users.filter((u) => u.userType === "individual");
    if (individuals.length === 0) return;

    const loadIndices = async () => {
      const results: Record<string, EngagementIndexResult> = {};
      await Promise.all(
        individuals.map(async (u) => {
          try {
            results[u.id] = await calculateEngagementIndex(u.id);
          } catch {
            // silently skip on error
          }
        })
      );
      setEngagementIndices(results);
    };

    loadIndices();
  }, [users]);

  const existingCompaniesForTenant = useMemo(() => {
    if (!userForm.tenantId) {
      return [];
    }

    const companyNames = users
      .filter((entry) => entry.userType === "company" && entry.tenantId === userForm.tenantId)
      .map((entry) => (entry.companyName || entry.fullName || "").trim())
      .filter(Boolean);

    return Array.from(new Set(companyNames)).sort((a, b) => a.localeCompare(b));
  }, [userForm.tenantId, users]);

  const normalizedUserPhone = useMemo(() => normalizePhone(userForm.phoneE164), [userForm.phoneE164]);

  const existingPhoneUser = useMemo(() => {
    if (!normalizedUserPhone || normalizedUserPhone === "+") {
      return null;
    }

    return (
      users.find((entry) => entry.phoneE164 === normalizedUserPhone && entry.id !== userForm.id) ?? null
    );
  }, [normalizedUserPhone, userForm.id, users]);

  const blockingExistingPhoneUser = useMemo(() => {
    if (!existingPhoneUser) {
      return null;
    }

    if (
      userForm.userType === "superadmin"
      && existingPhoneUser.isInvitation
      && existingPhoneUser.userType === "superadmin"
    ) {
      return null;
    }

    return existingPhoneUser;
  }, [existingPhoneUser, userForm.userType]);

  const selectedChecklistTenant = useMemo(
    () => tenants.find((tenant) => tenant.tenantId === selectedChecklistTenantId),
    [selectedChecklistTenantId, tenants]
  );

  function openDashboardMenu(
    menuKey: MenuKey,
    nextUsersFilter?: AppUserType,
    nextApprovalTab?: "promotion" | "cashout" | "listing" | "bot-hero",
    nextActivitiesTab?: SuperAdminActivitiesTab
  ) {
    if (nextUsersFilter) {
      setUsersFilter(nextUsersFilter);
    }
    if (nextApprovalTab) {
      setApprovalTab(nextApprovalTab);
    }
    if (nextActivitiesTab) {
      setActivitiesTab(nextActivitiesTab);
    }
    setMenuOpen(false);
    setActiveMenu(menuKey);
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setAuthUser(firebaseUser);
      if (!firebaseUser) {
        setProfile(null);
        return;
      }

      setBusy(true);
      setAuthError("");
      try {
        const resolved = await ensureSuperadminProfile(firebaseUser);
        setProfile(resolved);
        setInfo("Superadmin authenticated.");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to validate superadmin account.";
        setAuthError(message);
        await signOut(auth);
      } finally {
        setBusy(false);
      }
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!profile || activeMenu !== "dashboard") {
      return;
    }

    void loadDashboardStats(selectedDashboardTenant || undefined);
  }, [profile, activeMenu, selectedDashboardTenant]);

  useEffect(() => {
    if (!profile || activeMenu !== "users") {
      return;
    }

    void (async () => {
      await Promise.all([loadUsers(), loadTenants()]);
    })();
  }, [profile, activeMenu]);

  useEffect(() => {
    if (userForm.userType === "superadmin") {
      if (userForm.tenantId !== "platform" || userForm.companyName) {
        setUserForm((prev) => ({ ...prev, tenantId: "platform", companyName: "" }));
      }
      return;
    }

    if (userForm.tenantId === "platform") {
      setUserForm((prev) => ({ ...prev, tenantId: "", companyName: "" }));
    }
  }, [userForm.companyName, userForm.tenantId, userForm.userType]);

  useEffect(() => {
    if (userForm.userType === "company") {
      return;
    }

    if (userForm.companyName && !existingCompaniesForTenant.includes(userForm.companyName)) {
      setUserForm((prev) => ({ ...prev, companyName: "" }));
    }
  }, [existingCompaniesForTenant, userForm.companyName, userForm.userType]);

  useEffect(() => {
    if (!profile || (activeMenu !== "dashboard" && activeMenu !== "tenants" && activeMenu !== "coins" && activeMenu !== "referrals")) {
      return;
    }

    void loadTenants();
  }, [profile, activeMenu]);

  useEffect(() => {
    if (!profile || activeMenu !== "activities") {
      return;
    }

    void (async () => {
      try {
        const rows = await getPlatformAssignmentsForAssigner();

        setAssignedActivities(rows);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to load assigned activities.";
        setAuthError(message);
        setAssignedActivities([]);
      }
    })();
  }, [profile, activeMenu]);

  useEffect(() => {
    if (!profile || activeMenu !== "referrals") {
      return;
    }

    void loadReferrals();
  }, [profile, activeMenu]);

    useEffect(() => {
      if (!userModalOpen && !tenantModalOpen) {
        return;
      }

      function handleEscape(event: KeyboardEvent) {
        if (event.key !== "Escape") {
          return;
        }

        if (tenantModalOpen) {
          setTenantModalOpen(false);
          return;
        }

        if (userModalOpen) {
          setUserModalOpen(false);
        }
      }

      window.addEventListener("keydown", handleEscape);
      return () => {
        window.removeEventListener("keydown", handleEscape);
      };
    }, [tenantModalOpen, userModalOpen]);

  async function sendOtp() {
    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      if (!isValidEmail(loginEmail)) {
        throw new Error("Please enter a valid email address.");
      }

      await sendEmailOtp(loginEmail);
      setOtpSent(true);
      setInfo("We emailed you a login code. Enter it to continue.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to send code.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function passwordLogin() {
    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      if (!isValidEmail(loginEmail)) throw new Error("Please enter a valid email address.");
      if (!loginPassword) throw new Error("Please enter your password.");
      await signInWithPassword(loginEmail, loginPassword);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword() {
    const problem = validateNewPassword(newPassword, confirmPassword);
    if (problem) {
      setAuthError(problem);
      return;
    }

    setBusy(true);
    setAuthError("");
    try {
      await setUserPassword(newPassword);
      setNeedsPassword(false);
      setResetPassword(false);
      setNewPassword("");
      setConfirmPassword("");
      setInfo("Password saved.");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not save password.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    if (!otpSent) {
      setAuthError("Request a code first.");
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      await verifyEmailOtp(loginEmail, otp);
      if (resetPassword || !(await currentUserHasPassword())) setNeedsPassword(true);
      setInfo("Code verified successfully.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid code.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function loadUsers() {
    try {
      const [directory, invitationsSnap] = await Promise.all([
        listAdminUserMemberships(),
        getDocs(query(collection(db, "invitations"), where("status", "==", "pending"))),
      ]);

      const claimed: AppUser[] = mapAdminMembershipDirectory(directory);

      const invited: AppUser[] = invitationsSnap.docs.map((entry) => {
        const data = entry.data() as Record<string, unknown>;
        const userType = (data.userType as AppUserType) ?? "individual";
        return {
          id: entry.id,
          fullName: String(data.fullName ?? ""),
          email: String(data.email ?? ""),
          phoneE164: String(data.phoneE164 ?? ""),
          userType,
          status: "inactive" as Status,
          tenantId: String(data.tenantId ?? ""),
          companyName: String(data.companyName ?? ""),
          createdAt: data.createdAt as Timestamp | undefined,
          updatedAt: data.updatedAt as Timestamp | undefined,
          isInvitation: true,
          invitationId: entry.id,
        };
      });

      const mapped = [...claimed, ...invited].sort((a, b) =>
        a.fullName.localeCompare(b.fullName)
      );

      setUsers(mapped);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load users.";
      setAuthError(message);
      setUsers([]);
    }
  }

  async function loadDashboardStats(tenantId?: string) {
    try {
      const usersQuery = tenantId
        ? query(collection(db, "users"), where("tenantId", "==", tenantId))
        : collection(db, "users");
      const assignmentsQuery = tenantId
        ? query(collection(db, "assignments"), where("tenantId", "==", tenantId))
        : collection(db, "assignments");
      const programsQuery = tenantId
        ? query(collection(db, "programs"), where("tenantId", "==", tenantId))
        : collection(db, "programs");
      const assessmentsQuery = tenantId
        ? query(collection(db, "assessments"), where("tenantId", "==", tenantId))
        : collection(db, "assessments");
      const eventsQuery = tenantId
        ? query(collection(db, "events"), where("tenantId", "==", tenantId))
        : collection(db, "events");

      const [usersSnap, tenantsSnap, assignmentsSnap, programsSnap, assessmentsSnap, eventsSnap] = await Promise.all([
        getDocs(usersQuery),
        getDocs(collection(db, "tenants")),
        getDocs(assignmentsQuery),
        getDocs(programsQuery),
        getDocs(assessmentsQuery),
        getDocs(eventsQuery),
      ]);
      const [walletSummary, allReferrals] = await Promise.all([
        listWalletSummary(tenantId),
        listAllReferrals(tenantId ? { tenantId } : undefined),
      ]);
      const [guestLogsSnap, allCoinOrders] = await Promise.all([
        getDocs(collection(db, "guestLogs")),
        listAllCoinOrders(),
      ]);
      const filteredCoinOrders = tenantId
        ? allCoinOrders.filter((o) => o.tenantId === tenantId)
        : allCoinOrders;
      const completedCoinOrders = filteredCoinOrders.filter((o) => o.status === "completed");
      const creditsPurchased = completedCoinOrders.reduce((sum, o) => sum + o.credits, 0);
      const creditsPurchasedOrders = completedCoinOrders.length;
      const guestLogs = guestLogsSnap.docs.map((row) => row.data() as Record<string, unknown>);
      const filteredGuestLogs = tenantId
        ? guestLogs.filter((row) => String(row.tenantId ?? "") === tenantId)
        : guestLogs;
      const guestsTotal = filteredGuestLogs.length;
      const userPhones = new Set(
        usersSnap.docs
          .map((entry) => String((entry.data() as Record<string, unknown>).phoneE164 ?? "").replace(/\D/g, ""))
          .filter(Boolean)
      );
      const guestsJoined = filteredGuestLogs.filter((row) => {
        const phone = String(row.guestPhone ?? "").replace(/\D/g, "");
        return phone.length > 0 && userPhones.has(phone);
      }).length;

      const [pendingCashoutSnap, approvedCashoutSnap, pendingPromotionRows, pendingBotHeroRows, pendingListingRows] = await Promise.all([
        tenantId
          ? getDocs(query(collection(db, "cashoutRequests"), where("status", "==", "pending"), where("tenantId", "==", tenantId)))
          : getDocs(query(collection(db, "cashoutRequests"), where("status", "==", "pending"))),
        tenantId
          ? getDocs(query(collection(db, "cashoutRequests"), where("status", "==", "approved"), where("tenantId", "==", tenantId)))
          : getDocs(query(collection(db, "cashoutRequests"), where("status", "==", "approved"))),
        listPromotionRequests(tenantId),
        listPendingBotHeroRequests(tenantId),
        listListingRequests(tenantId),
      ]);

      const users = usersSnap.docs.map((entry) => entry.data() as Omit<AppUser, "id">);
      const assignments = assignmentsSnap.docs.map((entry) => entry.data() as Record<string, unknown>);
      const programAssignments = assignments.filter((entry) => String(entry.activityType ?? "") === "program");
      const assessmentAssignments = assignments.filter((entry) => String(entry.activityType ?? "") === "assessment");
      const programsAssigned = programAssignments.length;
      const programsCompleted = programAssignments.filter((entry) => String(entry.status ?? "") === "completed").length;
      const assessmentsAssigned = assessmentAssignments.length;
      const assessmentsCompleted = assessmentAssignments.filter((entry) => String(entry.status ?? "") === "completed").length;
      const totalActivitiesAssigned = assignments.length;
      const totalActivitiesCompleted = assignments.filter((entry) => String(entry.status ?? "") === "completed").length;
      const referralsMade = allReferrals.length;
      const referralsJoined = allReferrals.filter((r) => r.status === "joined").length;
      const pendingCashoutRequests = pendingCashoutSnap.size;
      const totalCashoutRequests = pendingCashoutSnap.size + approvedCashoutSnap.size;
      const pendingPromotionRequests = pendingPromotionRows.length;
      const pendingBotHeroRequests = pendingBotHeroRows.length;
      const pendingListingRequests = pendingListingRows.length;
      const cashoutCredits = approvedCashoutSnap.docs.reduce((sum, doc) => {
        const creditsRequested = Number((doc.data() as Record<string, unknown>).creditsRequested ?? 0);
        return sum + (Number.isFinite(creditsRequested) ? creditsRequested : 0);
      }, 0);
      const normalizedCashoutCredits = Number.isFinite(cashoutCredits) ? cashoutCredits : 0;
      const pendingApprovalItems =
        pendingCashoutRequests + pendingPromotionRequests + pendingBotHeroRequests;

      setDashboardStats({
        tenants: tenantsSnap.size,
        programs: programsSnap.size,
        assessments: assessmentsSnap.size,
        events: eventsSnap.size,
        programsCompleted,
        programsAssigned,
        assessmentsCompleted,
        assessmentsAssigned,
        totalActivitiesCompleted,
        totalActivitiesAssigned,
        totalIssuedCoins: walletSummary.totalIssuedCoins,
        totalUtilizedCoins: walletSummary.totalUtilizedCoins,
        companies: users.filter((entry) => entry.userType === "company").length,
        professionals: users.filter((entry) => entry.userType === "professional").length,
        individuals: users.filter((entry) => entry.userType === "individual").length,
        referralsMade,
        referralsJoined,
        pendingCashoutRequests,
        totalCashoutRequests,
        pendingPromotionRequests,
        pendingBotHeroRequests,
        pendingListingRequests,
        pendingApprovalItems,
        guestsJoined,
        guestsTotal,
        creditsPurchased,
        creditsPurchasedOrders,
        cashoutCredits: normalizedCashoutCredits,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load dashboard stats.";
      setAuthError(message);
      setDashboardStats(EMPTY_DASHBOARD_STATS);
    }
  }

  async function loadTenants() {
    try {
      const tenantsRef = collection(db, "tenants");
      const snap = await getDocs(tenantsRef);

      const mapped: TenantRecord[] = snap.docs
        .map((entry) => {
          const data = entry.data() as Omit<TenantRecord, "id">;
          return {
            id: entry.id,
            ...data,
          };
        })
        .sort((a, b) => a.tenantName.localeCompare(b.tenantName));

      setTenants(mapped);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load tenants.";
      setAuthError(message);
      setTenants([]);
    }
  }

  async function loadReferrals() {
    try {
      const rows = await listAllReferrals({
        referrerRole: referralRoleFilter,
        referredType: referralTypeFilter,
        status: referralStatusFilter,
        tenantId: referralTenantFilter !== "all" ? referralTenantFilter : undefined,
      });
      setReferrals(rows);
      setSelectedReferralIds([]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load referrals.";
      setAuthError(message);
      setReferrals([]);
    }
  }

  async function handleSuperAdminReminderSend() {
    if (!profile || selectedReferralIds.length === 0) {
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      const sentCount = await sendReferralReminders({
        referralIds: selectedReferralIds,
        actorUserId: profile.id,
      });
      setInfo(`Reminder placeholder sent for ${sentCount} referral${sentCount === 1 ? "" : "s"}.`);
      await loadReferrals();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to send referral reminders.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  function openAddUserModal() {
    setUserForm({ ...EMPTY_USER_FORM, userType: usersFilter === "all" ? "individual" : usersFilter });
    setUserModalOpen(true);
  }

  function openEditUserModal(target: AppUser) {
    setUserForm({
      id: target.id,
      fullName: target.fullName ?? "",
      email: target.email,
      phoneE164: target.phoneE164,
      userType: target.userType,
      status: target.status,
      tenantId: target.tenantId ?? "",
      companyName: target.companyName ?? "",
      associatedCompanyId: target.associatedCompanyId ?? "",
      associatedProfessionalId: target.associatedProfessionalId ?? "",
      userUpdatedAt: target.userUpdatedAt ?? "",
      membershipUpdatedAt: target.membershipUpdatedAt ?? "",
      originalFullName: target.fullName ?? "",
      originalPhone: target.phoneE164 ?? "",
    });
    setUserModalOpen(true);
  }

  function openAddTenantModal() {
    setTenantForm({ ...EMPTY_TENANT_FORM });
    setTenantManageView("tenants");
    setTenantModalOpen(true);
  }

  async function detectChecklistFromSystem(tenantId: string): Promise<TenantFormState["activationChecklist"]> {
    const tenantSnap = await getDoc(doc(db, "tenants", tenantId));
    const tenantData = tenantSnap.exists() ? (tenantSnap.data() as Record<string, unknown>) : {};

    const mailConfig = (tenantData.mailConfig as Record<string, unknown> | undefined) ?? {};
    const walletConfig = (tenantData.walletConfig as Record<string, unknown> | undefined) ?? {};
    const cashoutConfig = (walletConfig.cashout as Record<string, unknown> | undefined) ?? {};
    const botConfig = (tenantData.botConfig as Record<string, unknown> | undefined) ?? {};

    const mailConfigReady = Boolean(
      mailConfig.enabled === true
      && String(mailConfig.fromEmail ?? "").trim()
      && String(mailConfig.fromName ?? "").trim()
    );

    const walletConfigReady = Boolean(
      Number.isFinite(toSafeNumber(walletConfig.superAdminOpeningCoins))
      && Number.isFinite(toSafeNumber(walletConfig.registrationFreeCoins))
      && Number.isFinite(toSafeNumber(walletConfig.referralFreeCoins))
      && Number.isFinite(toSafeNumber(cashoutConfig.creditCost))
      && Number.isFinite(toSafeNumber(cashoutConfig.cashbackPercentage))
      && Number.isFinite(toSafeNumber(cashoutConfig.minimumCredits))
      && toSafeNumber(cashoutConfig.cashbackPercentage) >= 0
      && toSafeNumber(cashoutConfig.cashbackPercentage) <= 100
      && toSafeNumber(cashoutConfig.minimumCredits) >= 1
    );

    const botConfigReady = Boolean(
      (botConfig.visible === true || botConfig.studioBotEnabled === true || botConfig.professionalBotEnabled === true)
      && String(botConfig.personaName ?? "").trim()
      && toSafeNumber(botConfig.messageCap) >= 1
    );

    const publishedQueries = await Promise.all([
      getDocs(query(collection(db, "programs"), where("status", "==", "published"), limit(60))),
      getDocs(query(collection(db, "events"), where("status", "==", "published"), limit(60))),
      getDocs(query(collection(db, "assessments"), where("status", "==", "published"), limit(60))),
    ]);

    const contentPublished = publishedQueries.some((snap) =>
      snap.docs.some((entry) => isRecordInTenantScope(entry.data() as Record<string, unknown>, tenantId))
    );

    return {
      mailConfigReady,
      walletConfigReady,
      botConfigReady,
      contentPublished,
    };
  }

  async function hydrateChecklistFromSystem(tenantId: string): Promise<void> {
    if (!tenantId) {
      setChecklistForm(toActivationChecklist());
      return;
    }

    setChecklistAutoLoading(true);
    try {
      const systemChecklist = await detectChecklistFromSystem(tenantId);
      const existingChecklist = toActivationChecklist(tenants.find((tenant) => tenant.tenantId === tenantId));

      setChecklistForm({
        mailConfigReady: existingChecklist.mailConfigReady || systemChecklist.mailConfigReady,
        walletConfigReady: existingChecklist.walletConfigReady || systemChecklist.walletConfigReady,
        botConfigReady: existingChecklist.botConfigReady || systemChecklist.botConfigReady,
        contentPublished: existingChecklist.contentPublished || systemChecklist.contentPublished,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to auto-evaluate tenant checklist.";
      setAuthError(message);
    } finally {
      setChecklistAutoLoading(false);
    }
  }

  function openChecklistManager() {
    setTenantManageView("checklist");
    if (!selectedChecklistTenantId && tenants.length > 0) {
      const first = tenants[0];
      setSelectedChecklistTenantId(first.tenantId);
      void hydrateChecklistFromSystem(first.tenantId);
      return;
    }

    if (selectedChecklistTenantId) {
      void hydrateChecklistFromSystem(selectedChecklistTenantId);
    }
  }

  function handleChecklistTenantChange(tenantId: string) {
    setSelectedChecklistTenantId(tenantId);
    void hydrateChecklistFromSystem(tenantId);
  }

  function openEditTenantModal(target: TenantRecord) {
    setTenantForm({
      tenantId: target.tenantId,
      tenantName: target.tenantName,
      domainName: target.domainName,
      rootContext: target.rootContext,
      status: target.status,
      competencyFramework: {
        competencyId: target.competencyFramework?.competencyId ?? "",
        competencyName: target.competencyFramework?.competencyName ?? "",
      },
      landingConfig: {
        sectionPrograms: target.landingConfig?.sections?.programs ?? true,
        sectionTools: target.landingConfig?.sections?.tools ?? true,
        sectionEvents: target.landingConfig?.sections?.events ?? true,
        carouselPrograms: target.landingConfig?.carouselItemLimits?.programs ?? 8,
        carouselTools: target.landingConfig?.carouselItemLimits?.tools ?? 8,
        carouselEvents: target.landingConfig?.carouselItemLimits?.events ?? 8,
        labelPrograms: target.landingConfig?.displayLabels?.programs ?? "Programs",
        labelTools: target.landingConfig?.displayLabels?.tools ?? "Tools",
        labelEvents: target.landingConfig?.displayLabels?.events ?? "Events",
        introPrograms:
          target.landingConfig?.sectionIntros?.programs ??
          "Each programme pairs a clear commercial use case with a polished learner experience.",
        introTools:
          target.landingConfig?.sectionIntros?.tools ??
          "Every tool supports stronger diagnostics, better reporting, and premium client journeys.",
        introEvents:
          target.landingConfig?.sectionIntros?.events ??
          "From roundtables to showcases, each event is designed for practical outcomes.",
      },
      walletConfig: {
        superAdminOpeningCoins: target.walletConfig?.superAdminOpeningCoins ?? 100000,
        registrationFreeCoins: target.walletConfig?.registrationFreeCoins ?? 10,
        referralFreeCoins: target.walletConfig?.referralFreeCoins ?? 5,
        cashoutCreditCost: target.walletConfig?.cashout?.creditCost ?? 25,
        cashoutCashbackPercentage: target.walletConfig?.cashout?.cashbackPercentage ?? 80,
        cashoutMinimumCredits: target.walletConfig?.cashout?.minimumCredits ?? 40,
      },
      mailConfig: {
        enabled: target.mailConfig?.enabled ?? false,
        fromEmail: target.mailConfig?.fromEmail ?? "",
        fromName: target.mailConfig?.fromName ?? "",
      },
      botConfig: {
        visible: target.botConfig?.visible ?? false,
        studioBotEnabled: target.botConfig?.studioBotEnabled ?? false,
        professionalBotEnabled: target.botConfig?.professionalBotEnabled ?? false,
        personaName: target.botConfig?.personaName ?? "",
          personaAvatar: target.botConfig?.personaAvatar ?? "",
        messageCap: target.botConfig?.messageCap ?? 5,
      },
      leadConfig: {
        enableCompanyLead: target.leadConfig?.enableCompanyLead ?? false,
        enableCoachLead: target.leadConfig?.enableCoachLead ?? false,
        enableIndividualLead: target.leadConfig?.enableIndividualLead ?? false,
        companyLeadFee: Math.max(0, Math.floor(Number(target.leadConfig?.companyLeadFee ?? 0))),
        coachLeadFee: Math.max(0, Math.floor(Number(target.leadConfig?.coachLeadFee ?? 0))),
        individualLeadFee: Math.max(0, Math.floor(Number(target.leadConfig?.individualLeadFee ?? 0))),
      },
      searchConfig: {
        enabled: target.searchConfig?.enabled ?? false,
        programs: target.searchConfig?.programs ?? false,
        assessments: target.searchConfig?.assessments ?? false,
        events: target.searchConfig?.events ?? false,
        professional: target.searchConfig?.professional ?? false,
        individual: target.searchConfig?.individual ?? false,
        company: target.searchConfig?.company ?? false,
      },
      developmentConfig: {
        enabled: target.developmentConfig?.enabled ?? false,
        freePlans: Math.max(0, Math.floor(Number(target.developmentConfig?.freePlans ?? 1))),
        costPerPlanCredits: Math.max(0, Math.floor(Number(target.developmentConfig?.costPerPlanCredits ?? 0))),
      },
      referralConfig: {
        enableReferrals: target.referralConfig?.enableReferrals ?? true,
      },
      activationChecklist: {
        mailConfigReady: target.activationChecklist?.mailConfigReady ?? false,
        walletConfigReady: target.activationChecklist?.walletConfigReady ?? false,
        botConfigReady: target.activationChecklist?.botConfigReady ?? false,
        contentPublished: target.activationChecklist?.contentPublished ?? false,
      },
    });
    setTenantModalOpen(true);
  }

  async function saveProfile() {
    if (!profile) {
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      await updateDoc(doc(db, "users", profile.id), {
        fullName: profile.fullName.trim(),
        email: profile.email.trim(),
        updatedAt: serverTimestamp(),
      });
      setInfo("Profile updated.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update profile.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function saveTenantChecklist() {
    if (!profile || !selectedChecklistTenantId) {
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      const checklistCompleted = isChecklistComplete(checklistForm);
      if (selectedChecklistTenant?.status === "active" && !checklistCompleted) {
        throw new Error("Active tenant checklist cannot be marked incomplete. Set tenant status to inactive first.");
      }

      await updateDoc(doc(db, "tenants", selectedChecklistTenantId), {
        activationChecklist: {
          ...checklistForm,
          completed: checklistCompleted,
          updatedBy: profile.id,
          updatedAt: serverTimestamp(),
        },
        updatedAt: serverTimestamp(),
        updatedBy: profile.id,
      });

      setInfo("Tenant checklist saved.");
      await loadTenants();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save tenant checklist.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function saveUser() {
    if (!profile) {
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      const trimmedName = userForm.fullName.trim();
      const normalizedPhone = userForm.phoneE164.trim() ? normalizePhone(userForm.phoneE164) : "";
      const normalizedEmail = userForm.email.trim();
      const normalizedTenantId = userForm.userType === "superadmin" ? "platform" : userForm.tenantId.trim();
      const normalizedCompanyName = userForm.companyName.trim();

      if ((!userForm.id || userForm.fullName !== userForm.originalFullName) && !trimmedName) {
        throw new Error("Name is required.");
      }

      if ((!userForm.id && !normalizedPhone) || ((!userForm.id || userForm.phoneE164 !== userForm.originalPhone) &&
          normalizedPhone && (normalizedPhone === "+" || normalizedPhone.length < 10))) {
        throw new Error("Phone number is required and must be valid.");
      }

      if (blockingExistingPhoneUser) {
        throw new Error("This phone number is already linked to another user.");
      }

      if (!normalizedTenantId) {
        throw new Error("Tenant is required.");
      }

      if (userForm.userType === "company" && !normalizedCompanyName) {
        throw new Error("Company name is required when user type is company.");
      }

      if (userForm.id) {
        await updateAdminUserMembership({
          userId: userForm.id, tenantId: normalizedTenantId, userType: userForm.userType,
          status: userForm.status,
          fullName: userForm.fullName === userForm.originalFullName ? null : trimmedName,
          phone: userForm.phoneE164 === userForm.originalPhone ? null : normalizedPhone,
          companyName: normalizedCompanyName, associatedCompanyId: userForm.associatedCompanyId || null,
          associatedProfessionalId: userForm.associatedProfessionalId || null,
          userUpdatedAt: userForm.userUpdatedAt, membershipUpdatedAt: userForm.membershipUpdatedAt || null,
        });
      } else if (userForm.userType === "superadmin") {
        await createSuperadminUser({
          fullName: trimmedName,
          email: normalizedEmail,
          phoneE164: normalizedPhone,
          status: userForm.status,
        });
      } else {
        const existingInvite = await findPendingInvitationByPhone({
          tenantId: normalizedTenantId,
          phoneE164: normalizedPhone,
        });
        if (existingInvite) {
          throw new Error("An invitation has already been sent to this phone number. The user will appear in the list once they sign in.");
        }

        // All user types (company, professional, individual) go through the invitation flow.
        // Wallet creation and treasury debit happen automatically at claim time.
        await createInvitation({
          tenantId: normalizedTenantId,
          userType: userForm.userType as InvitationUserType,
          role: userForm.userType as InvitationUserType,
          firstName: "",
          lastName: "",
          fullName: trimmedName,
          email: normalizedEmail,
          phoneE164: normalizedPhone,
          phone: normalizedPhone,
          associatedCompanyId: null,
          associatedProfessionalId: null,
          companyName: normalizedCompanyName || "",
          createdByUserId: profile.id,
          createdByRole: "superadmin",
        });

        try {
          const mailConfig = await getTenantMailConfig(normalizedTenantId);
          const tenantConfig = getTenantConfigById(normalizedTenantId);
          const roleLabel = userForm.userType === "company"
            ? tenantConfig?.roles.company ?? "Company"
            : userForm.userType === "professional"
              ? tenantConfig?.roles.professional ?? "Coach"
              : tenantConfig?.roles.individual ?? "Coachee";
          await sendInvitationEmail({
            mailConfig,
            tenantId: normalizedTenantId,
            inviteeEmail: normalizedEmail,
            inviteeName: trimmedName,
            inviterName: profile.fullName || "Super Admin",
            roleLabel,
            phoneE164: normalizedPhone,
          });
        } catch (mailError) {
          console.warn("Failed to send invitation email", mailError);
        }
      }

      setUserModalOpen(false);
      // Reset form after successful save
      setUserForm({
        ...EMPTY_USER_FORM,
        userType: usersFilter === "all" ? "individual" : usersFilter,
      });
      setInfo("User saved.");
      await loadUsers();
      await loadDashboardStats();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save user.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function saveTenant() {
    if (!profile) {
      return;
    }

    setBusy(true);
    setAuthError("");
    setInfo("");

    try {
      const tenantId = tenantForm.tenantId.trim().toLowerCase();
      const checklistCompleted = isChecklistComplete(tenantForm.activationChecklist);

      if (tenantForm.status === "active" && !checklistCompleted) {
        throw new Error("Tenant checklist must be fully completed before setting tenant status to active.");
      }

      let competencyId = tenantForm.competencyFramework.competencyId;
      if (competencyId && !frameworksSeeded) {
        await seedCompetencies(tenantId);
        setFrameworksSeeded(true);
        // The template was chosen before the final tenant id was known.
        competencyId = `${tenantId}__${competencyId.split("__").pop()}`;
      }

      const payload = {
        tenantId,
        tenantName: tenantForm.tenantName.trim(),
        domainName: tenantForm.domainName.trim(),
        rootContext: tenantForm.rootContext.trim(),
        status: tenantForm.status,
        competencyFramework: competencyId
          ? {
              competencyId,
              competencyName: tenantForm.competencyFramework.competencyName,
            }
          : null,
        landingConfig: {
          sections: {
            programs: tenantForm.landingConfig.sectionPrograms,
            tools: tenantForm.landingConfig.sectionTools,
            events: tenantForm.landingConfig.sectionEvents,
          },
          carouselItemLimits: {
            programs: tenantForm.landingConfig.carouselPrograms,
            tools: tenantForm.landingConfig.carouselTools,
            events: tenantForm.landingConfig.carouselEvents,
          },
          displayLabels: {
            programs: tenantForm.landingConfig.labelPrograms.trim() || "Programs",
            tools: tenantForm.landingConfig.labelTools.trim() || "Tools",
            events: tenantForm.landingConfig.labelEvents.trim() || "Events",
          },
          sectionIntros: {
            programs:
              tenantForm.landingConfig.introPrograms.trim() ||
              "Each programme pairs a clear commercial use case with a polished learner experience.",
            tools:
              tenantForm.landingConfig.introTools.trim() ||
              "Every tool supports stronger diagnostics, better reporting, and premium client journeys.",
            events:
              tenantForm.landingConfig.introEvents.trim() ||
              "From roundtables to showcases, each event is designed for practical outcomes.",
          },
        },
        walletConfig: {
          superAdminOpeningCoins: Math.max(0, Math.floor(tenantForm.walletConfig.superAdminOpeningCoins)),
          registrationFreeCoins: Math.max(0, Math.floor(tenantForm.walletConfig.registrationFreeCoins)),
          referralFreeCoins: Math.max(0, Math.floor(tenantForm.walletConfig.referralFreeCoins)),
          cashout: {
            creditCost: Math.max(0, Number(tenantForm.walletConfig.cashoutCreditCost)),
            cashbackPercentage: Math.min(100, Math.max(0, Number(tenantForm.walletConfig.cashoutCashbackPercentage))),
            minimumCredits: Math.max(1, Math.floor(Number(tenantForm.walletConfig.cashoutMinimumCredits))),
          },
        },
        mailConfig: {
          enabled: tenantForm.mailConfig.enabled,
          fromEmail: tenantForm.mailConfig.fromEmail.trim().toLowerCase(),
          fromName: tenantForm.mailConfig.fromName.trim(),
        },
        botConfig: {
          visible: tenantForm.botConfig.visible,
          studioBotEnabled: tenantForm.botConfig.studioBotEnabled,
          professionalBotEnabled: tenantForm.botConfig.professionalBotEnabled,
          personaName: tenantForm.botConfig.personaName.trim(),
                    personaAvatar: tenantForm.botConfig.personaAvatar.trim(),
          messageCap: Math.max(1, Math.min(20, tenantForm.botConfig.messageCap)),
        },
        leadConfig: {
          enableCompanyLead: tenantForm.leadConfig.enableCompanyLead,
          enableCoachLead: tenantForm.leadConfig.enableCoachLead,
          enableIndividualLead: tenantForm.leadConfig.enableIndividualLead,
          companyLeadFee: tenantForm.leadConfig.enableCompanyLead
            ? Math.max(0, Math.floor(tenantForm.leadConfig.companyLeadFee))
            : 0,
          coachLeadFee: tenantForm.leadConfig.enableCoachLead
            ? Math.max(0, Math.floor(tenantForm.leadConfig.coachLeadFee))
            : 0,
          individualLeadFee: tenantForm.leadConfig.enableIndividualLead
            ? Math.max(0, Math.floor(tenantForm.leadConfig.individualLeadFee))
            : 0,
        },
        searchConfig: {
          enabled: tenantForm.searchConfig.enabled,
          programs: tenantForm.searchConfig.enabled && tenantForm.searchConfig.programs,
          assessments: tenantForm.searchConfig.enabled && tenantForm.searchConfig.assessments,
          events: tenantForm.searchConfig.enabled && tenantForm.searchConfig.events,
          professional: tenantForm.searchConfig.enabled && tenantForm.searchConfig.professional,
          individual: tenantForm.searchConfig.enabled && tenantForm.searchConfig.individual,
          company: tenantForm.searchConfig.enabled && tenantForm.searchConfig.company,
        },
        developmentConfig: {
          enabled: tenantForm.developmentConfig.enabled,
          freePlans: tenantForm.developmentConfig.enabled
            ? Math.max(0, Math.floor(Number(tenantForm.developmentConfig.freePlans)))
            : 0,
          costPerPlanCredits: tenantForm.developmentConfig.enabled
            ? Math.max(0, Math.floor(Number(tenantForm.developmentConfig.costPerPlanCredits)))
            : 0,
        },
        referralConfig: {
          enableReferrals: tenantForm.referralConfig.enableReferrals,
        },
        activationChecklist: {
          mailConfigReady: tenantForm.activationChecklist.mailConfigReady,
          walletConfigReady: tenantForm.activationChecklist.walletConfigReady,
          botConfigReady: tenantForm.activationChecklist.botConfigReady,
          contentPublished: tenantForm.activationChecklist.contentPublished,
          completed: checklistCompleted,
          updatedBy: profile.id,
          updatedAt: serverTimestamp(),
        },
        updatedAt: serverTimestamp(),
        updatedBy: profile.id,
      };

      await setDoc(
        doc(db, "tenants", tenantId),
        {
          ...payload,
          createdAt: serverTimestamp(),
          createdBy: profile.id,
        },
        { merge: true }
      );

      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error("Authentication required to ensure tenant treasury wallet.");
      }

      const treasuryResponse = await fetch("/api/admin/tenants/ensure-treasury", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId,
          openingCoins: Math.max(0, Math.floor(tenantForm.walletConfig.superAdminOpeningCoins)),
        }),
      });

      if (!treasuryResponse.ok) {
        const errorPayload = (await treasuryResponse.json().catch(() => null)) as { error?: string } | null;
        const treasuryError = errorPayload?.error ?? "Failed to ensure tenant treasury wallet.";
        if (treasuryError.toLowerCase().includes("default credentials")) {
          await backfillTenantTreasuryWallets(tenantId);
        } else {
          throw new Error(treasuryError);
        }
      }

      setTenantModalOpen(false);
      setInfo("Tenant saved.");
      await loadTenants();
      await loadDashboardStats();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save tenant.";
      setAuthError(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBotAvatarUpload(file: File | null) {
    if (!file || !tenantForm.tenantId) {
      setBotAvatarFileName(null);
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setAuthError("Avatar image must be under 2MB.");
      return;
    }

    setBotAvatarUploadBusy(true);
    try {
      const tenantSlug = tenantForm.tenantId.trim().toLowerCase();
      const fileName = `${Date.now()}-${file.name}`;
      const storagePath = `tenants/${tenantSlug}/bot-avatars/${fileName}`;
      const storageRef = ref(storage, storagePath);

      await uploadBytes(storageRef, file, { contentType: file.type });
      const downloadURL = await getDownloadURL(storageRef);

      setBotAvatarFileName(file.name);
      setTenantForm((prev) => ({
        ...prev,
        botConfig: { ...prev.botConfig, personaAvatar: downloadURL },
      }));
      setInfo("Avatar uploaded successfully.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to upload avatar.";
      setAuthError(message);
    } finally {
      setBotAvatarUploadBusy(false);
    }
  }

  async function logout() {
    await signOut(auth);
    setMenuOpen(false);
    setInfo("Signed out.");
  }

  if (authUser && needsPassword) {
    return (
      <main className={styles.page}>
        <section className={styles.authCard}>
          <h1 className={styles.title}>{resetPassword ? "Reset Password" : "Create Your Password"}</h1>
          <p className={styles.subtitle}>Choose a password of at least 8 characters for signing in next time.</p>

          <label className={styles.label} htmlFor="new-password">
            New Password
          </label>
          <input
            id="new-password"
            type="password"
            className={styles.input}
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />

          <label className={styles.label} htmlFor="confirm-password">
            Confirm Password
          </label>
          <input
            id="confirm-password"
            type="password"
            className={styles.input}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />

          <div className={styles.actions}>
            <button type="button" className={styles.button} onClick={savePassword} disabled={busy}>
              {busy ? "Saving..." : "Save Password"}
            </button>
          </div>

          {authError ? <p className={styles.error}>{authError}</p> : null}
          {info ? <p className={styles.info}>{info}</p> : null}
        </section>
      </main>
    );
  }

  if (!authUser || !profile) {
    return (
      <main className={styles.page}>
        <section className={styles.authCard}>
          <h1 className={styles.title}>Superadmin Login</h1>
          <p className={styles.subtitle}>Sign in with your password, or use an email code if you are new or forgot it.</p>

          <label className={styles.label} htmlFor="admin-email">
            Email Address
          </label>
          <input
            id="admin-email"
            type="email"
            className={styles.input}
            placeholder="Enter your email"
            value={loginEmail}
            onChange={(event) => setLoginEmail(event.target.value)}
          />

          <label className={styles.label} htmlFor="admin-password">
            Password
          </label>
          <input
            id="admin-password"
            type="password"
            className={styles.input}
            autoComplete="current-password"
            value={loginPassword}
            onChange={(event) => setLoginPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !busy) void passwordLogin();
            }}
          />

          <div className={`${styles.actions} ${styles.actionsSplit}`}>
            <button type="button" className={styles.button} onClick={passwordLogin} disabled={busy || !loginPassword}>
              {busy ? "Signing in..." : "Sign In"}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                setResetPassword(true);
                void sendOtp();
              }}
              disabled={busy}
            >
              OTP Login
            </button>
          </div>

          {otpSent ? (
            <>
              <label className={styles.label} htmlFor="otp">
                Verification Code
              </label>
              <input
                id="otp"
                className={styles.input}
                placeholder="Enter code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 8))}
              />

              <div className={styles.actions}>
                <button type="button" className={styles.button} onClick={verifyOtp} disabled={busy || otp.length < 6}>
                  {busy ? "Verifying..." : "Verify Code"}
                </button>
              </div>
            </>
          ) : null}

          {authError ? <p className={styles.error}>{authError}</p> : null}
          {info ? <p className={styles.info}>{info}</p> : null}
        </section>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.toolbar}>
          <div className={styles.brandBlock}>
            <Image
              src="/sv_logo.png"
              alt="StudioVerse"
              width={40}
              height={40}
              className={styles.brandLogo}
            />
            <div className={styles.brandText}>
              <span className={styles.brandTitle}>StudioVerse</span>
              <span className={styles.brandSubtitle}>ADMIN</span>
            </div>
          </div>

          <div className={styles.profileArea} ref={menuRef}>
            <button type="button" className={styles.profileButton} onClick={() => setMenuOpen((prev) => !prev)}>
              <span className={styles.profileInitials}>{userInitials}</span>
              <span aria-hidden="true"> ▾</span>
            </button>
            {menuOpen ? (
              <section className={styles.menuPanel}>
                <div className={styles.menuUser}>
                  <p className={styles.menuName}>{profile?.fullName ?? "Super Admin"}</p>
                  <p className={styles.menuRole}>Super Admin</p>
                </div>

                {MENU_GROUPS.map((group) => (
                  <div key={group.key} className={styles.menuGroup}>
                    <p className={styles.menuGroupTitle}>{group.label}</p>
                    {group.itemKeys.map((itemKey) => {
                      const item = MENU_ITEMS.find((entry) => entry.key === itemKey);
                      if (!item) {
                        return null;
                      }
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={`${styles.menuItem} ${activeMenu === item.key ? styles.menuItemActive : ""}`}
                          onClick={() => {
                            setActiveMenu(item.key);
                            setMenuOpen(false);
                          }}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                ))}
                <hr className={styles.menuDivider} />
                <button type="button" className={styles.menuItem} onClick={logout}>
                  Sign Out
                </button>
              </section>
            ) : null}
          </div>
        </header>

        <section className={styles.grid}>
          {activeMenu === "dashboard" ? (
            <article className={styles.card}>
              <h2>Dashboard</h2>
              <p className={styles.subtitle}>Platform-level overview across tenants, content, and user categories.</p>

              <div className={styles.filterRow}>
                <label className={styles.filterLabel} htmlFor="dashboard-tenant-filter">View by Tenant</label>
                <select
                  id="dashboard-tenant-filter"
                  className={styles.select}
                  value={selectedDashboardTenant}
                  onChange={(e) => setSelectedDashboardTenant(e.target.value)}
                >
                  <option value="">All Tenants</option>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>{t.tenantName}</option>
                  ))}
                </select>
              </div>

              {/* ── Section 1: Tenant ── */}
              {!selectedDashboardTenant && (
                <div className={styles.dashboardSection}>
                  <p className={styles.dashboardSectionTitle}>Tenant</p>
                  <div className={styles.dashboardGrid}>
                    <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("tenants")}>
                      <p className={styles.statLabel}>No of Tenants</p>
                      <p className={styles.statValue}>{dashboardStats.tenants}</p>
                    </button>
                  </div>
                </div>
              )}

              {/* ── Section 2: Actions ── */}
              <div className={styles.dashboardSection}>
                <p className={styles.dashboardSectionTitle}>Actions</p>
                <div className={styles.dashboardGrid}>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("approve-requests", undefined, "promotion")}>
                    <p className={styles.statLabel}>Promotion Requests</p>
                    <p className={styles.statValue}>{dashboardStats.pendingPromotionRequests}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("approve-requests", undefined, "cashout")}>
                    <p className={styles.statLabel}>Cashout Requests</p>
                    <p className={styles.statValue}>{dashboardStats.pendingCashoutRequests}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("approve-requests", undefined, "listing")}>
                    <p className={styles.statLabel}>Listing Requests</p>
                    <p className={styles.statValue}>{dashboardStats.pendingListingRequests}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("approve-requests", undefined, "bot-hero")}>
                    <p className={styles.statLabel}>Bot Requests</p>
                    <p className={styles.statValue}>{dashboardStats.pendingBotHeroRequests}</p>
                  </button>
                </div>
              </div>

              {/* ── Section 3: Wallet ── */}
              <div className={styles.dashboardSection}>
                <p className={styles.dashboardSectionTitle}>Wallet</p>
                <div className={styles.dashboardGrid}>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("coins")}>
                    <p className={styles.statLabel}>Coins Utilized / Issued</p>
                    <p className={styles.statValue}>{dashboardStats.totalUtilizedCoins}/{dashboardStats.totalIssuedCoins}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("orders")}>
                    <p className={styles.statLabel}>Credits Purchased / Orders</p>
                    <p className={styles.statValue}>{dashboardStats.creditsPurchased}/{dashboardStats.creditsPurchasedOrders ?? 0}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("approve-requests")}>
                    <p className={styles.statLabel}>Cashout Credits / Requests</p>
                    <p className={styles.statValue}>{dashboardStats.cashoutCredits ?? 0}/{dashboardStats.totalCashoutRequests ?? 0}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("orders")}>
                    <p className={styles.statLabel}>Cashout Credits/Credits Purchased</p>
                    <p className={styles.statValue}>{dashboardStats.cashoutCredits ?? 0}/{dashboardStats.creditsPurchased ?? 0}</p>
                  </button>
                </div>
              </div>

              {/* ── Section 4: Users ── */}
              <div className={styles.dashboardSection}>
                <p className={styles.dashboardSectionTitle}>Users</p>
                <div className={styles.dashboardGrid}>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("users", "company")}>
                    <p className={styles.statLabel}>No of Companies</p>
                    <p className={styles.statValue}>{dashboardStats.companies}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("users", "professional")}>
                    <p className={styles.statLabel}>No of Professionals</p>
                    <p className={styles.statValue}>{dashboardStats.professionals}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("users", "individual")}>
                    <p className={styles.statLabel}>No of Individuals</p>
                    <p className={styles.statValue}>{dashboardStats.individuals}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("referrals")}>
                    <p className={styles.statLabel}>Referrals Joined / Made</p>
                    <p className={styles.statValue}>{dashboardStats.referralsJoined}/{dashboardStats.referralsMade}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("logs")}>
                    <p className={styles.statLabel}>Total Guests (Joined / Bot)</p>
                    <p className={styles.statValue}>{dashboardStats.guestsJoined}/{dashboardStats.guestsTotal}</p>
                  </button>
                </div>
              </div>

              {/* ── Section 5: Resources ── */}
              <div className={styles.dashboardSection}>
                <p className={styles.dashboardSectionTitle}>Resources</p>
                <div className={styles.dashboardGrid}>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("programs")}>
                    <p className={styles.statLabel}>Total Programs</p>
                    <p className={styles.statValue}>{dashboardStats.programs}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("tools")}>
                    <p className={styles.statLabel}>Total Assessments</p>
                    <p className={styles.statValue}>{dashboardStats.assessments}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("events")}>
                    <p className={styles.statLabel}>Total Events</p>
                    <p className={styles.statValue}>{dashboardStats.events}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("activities", undefined, undefined, "assigned-activities")}>
                    <p className={styles.statLabel}>Activities (Complete / Assigned)</p>
                    <p className={styles.statValue}>{dashboardStats.totalActivitiesCompleted}/{dashboardStats.totalActivitiesAssigned}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("activities", undefined, undefined, "assigned-activities")}>
                    <p className={styles.statLabel}>Programs (Complete / Assigned)</p>
                    <p className={styles.statValue}>{dashboardStats.programsCompleted}/{dashboardStats.programsAssigned}</p>
                  </button>
                  <button type="button" className={styles.statTileButton} onClick={() => openDashboardMenu("activities", undefined, undefined, "assigned-activities")}>
                    <p className={styles.statLabel}>Assessments (Complete / Assigned)</p>
                    <p className={styles.statValue}>{dashboardStats.assessmentsCompleted}/{dashboardStats.assessmentsAssigned}</p>
                  </button>
                </div>
              </div>
            </article>
          ) : null}

          {/* Removed invalid promotion-requests menu handling. Not a valid MenuKey. */}

          {activeMenu === "profile" ? (
            <article className={styles.card}>
              <h2>Update Profile</h2>
              <p className={styles.pageDescription}>Update your super admin credentials and profile information.</p>
              <label className={styles.label} htmlFor="profile-name">
                Name
              </label>
              <input
                id="profile-name"
                className={styles.input}
                value={profile.fullName}
                onChange={(event) => setProfile({ ...profile, fullName: event.target.value })}
              />

              <label className={styles.label} htmlFor="profile-email">
                Email
              </label>
              <input
                id="profile-email"
                className={styles.input}
                value={profile.email}
                onChange={(event) => setProfile({ ...profile, email: event.target.value })}
              />

              <div className={styles.actions}>
                <button type="button" className={styles.button} onClick={saveProfile} disabled={busy}>
                  Save Profile
                </button>
              </div>
            </article>
          ) : null}

          {activeMenu === "users" ? (
            <div className={styles.usersGrid}>
              {/* Left Card: Manage Users Form */}
              <section className={styles.card}>
                <h2 className={styles.title}>Manage Users</h2>
                <p className={styles.subtitle}>Create or add users to the platform.</p>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="create-user-type">
                    Create User Type
                  </label>
                  <select
                    id="create-user-type"
                    className={styles.select}
                    value={userForm.userType}
                    onChange={(event) =>
                      setUserForm((prev) => ({ ...prev, userType: event.target.value as AppUserType }))
                    }
                  >
                    <option value="superadmin">Superadmin</option>
                    <option value="company">Company</option>
                    <option value="professional">Professional</option>
                    <option value="individual">Individual</option>
                  </select>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-tenant-id-input">
                    Tenant
                  </label>
                  <select
                    id="user-tenant-id-input"
                    className={styles.select}
                    value={userForm.userType === "superadmin" ? "platform" : userForm.tenantId}
                    onChange={(event) => setUserForm((prev) => ({ ...prev, tenantId: event.target.value }))}
                    disabled={userForm.userType === "superadmin"}
                  >
                    <option value="">Select tenant</option>
                    {tenants.map((tenant) => (
                      <option key={tenant.id} value={tenant.tenantId}>
                        {tenant.tenantName} ({tenant.tenantId})
                      </option>
                    ))}
                    {userForm.userType === "superadmin" ? <option value="platform">Platform</option> : null}
                  </select>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-company-name-input">
                    Company
                  </label>
                  {userForm.userType === "company" ? (
                    <input
                      id="user-company-name-input"
                      className={styles.input}
                      placeholder="Company name"
                      value={userForm.companyName}
                      onChange={(event) => setUserForm((prev) => ({ ...prev, companyName: event.target.value }))}
                    />
                  ) : (
                    <select
                      id="user-company-name-input"
                      className={styles.select}
                      value={userForm.companyName}
                      onChange={(event) => setUserForm((prev) => ({ ...prev, companyName: event.target.value }))}
                      disabled={!userForm.tenantId || userForm.userType === "superadmin"}
                    >
                      <option value="">No company</option>
                      {existingCompaniesForTenant.map((companyName) => (
                        <option key={companyName} value={companyName}>
                          {companyName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-name-input">
                    Name
                  </label>
                  <input
                    id="user-name-input"
                    className={styles.input}
                    placeholder="Full name"
                    value={userForm.fullName}
                    onChange={(event) => setUserForm((prev) => ({ ...prev, fullName: event.target.value }))}
                  />
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-phone-input">
                    Phone Number
                  </label>
                  <input
                    id="user-phone-input"
                    className={styles.input}
                    placeholder="+91..."
                    value={userForm.phoneE164}
                    onChange={(event) => setUserForm((prev) => ({ ...prev, phoneE164: event.target.value }))}
                  />
                  {blockingExistingPhoneUser ? (
                    <p className={styles.error}>Phone already exists for user: {blockingExistingPhoneUser.fullName}</p>
                  ) : null}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-status-input">
                    Status
                  </label>
                  <select
                    id="user-status-input"
                    className={styles.select}
                    value={userForm.status}
                    onChange={(event) => setUserForm((prev) => ({ ...prev, status: event.target.value as Status }))}
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="user-email-input">
                    Email Address
                  </label>
                  <input
                    id="user-email-input"
                    className={styles.input}
                    type="email"
                    placeholder="user@example.com (optional)"
                    value={userForm.email}
                    onChange={(event) => setUserForm((prev) => ({ ...prev, email: event.target.value }))}
                  />
                </div>

                <div className={styles.actions}>
                  <button type="button" className={styles.button} onClick={saveUser} disabled={busy}>
                    {busy ? "Creating..." : "Create User"}
                  </button>
                </div>

                {authError && <p className={styles.error}>{authError}</p>}
                {info && <p className={styles.info}>{info}</p>}
              </section>

              {/* Right Card: Users List with Filter */}
              <section className={styles.card}>
                <h2 className={styles.title}>Users In Scope</h2>
                <p className={styles.subtitle}>View and manage existing users by type.</p>

                <div className={styles.filterRow}>
                  {(["all", "superadmin", "company", "professional", "individual"] as UsersFilter[]).map((value) => (
                    <label
                      key={value}
                      className={`${styles.filterPill} ${usersFilter === value ? styles.filterPillActive : ""}`}
                    >
                      <input
                        type="radio"
                        name="users-filter"
                        checked={usersFilter === value}
                        onChange={() => setUsersFilter(value)}
                        className={styles.filterRadio}
                      />
                      <span>{getUsersFilterLabel(value)}</span>
                    </label>
                  ))}
                </div>

                {filteredUsers.length === 0 ? (
                  <div className={styles.emptyCard}>No records found.</div>
                ) : (
                  <div className={styles.userStack}>
                    {filteredUsers.map((item) => (
                      <section key={`${item.isInvitation ? "invitation" : "user"}:${item.id}:${item.tenantId}`} className={styles.userItem}>
                        <div>
                          <div className={styles.userNameRow}>
                            <p className={styles.userName}>{item.fullName}</p>
                            {item.userType === "individual" && engagementIndices[item.id] !== undefined ? (
                              <span className={styles.engagementBadge}>
                                {Math.round((engagementIndices[item.id].score / 230) * 100)}%
                              </span>
                            ) : null}
                          </div>
                          <p className={styles.userMeta}>{item.email}</p>
                          <p className={styles.userMeta}>{item.phoneE164}</p>
                          <p className={styles.userMeta}>{item.tenantId} · {getUsersFilterLabel(item.userType)}</p>
                        </div>

                        <div className={styles.userActions}>
                          <span className={styles.statusBadge}>
                            {item.isInvitation ? "Invited" : item.status}
                          </span>
                          {item.isInvitation ? null : (
                            <button type="button" className={styles.rowAction} onClick={() => openEditUserModal(item)}>
                              Edit
                            </button>
                          )}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {activeMenu === "tenants" ? (
            <article className={styles.card}>
              <h2>Manage Tenants</h2>
              <p className={styles.subtitle}>Add or update tenant metadata used for route/domain resolution and record scoping.</p>

              <div className={styles.controlCard}>
                <div className={styles.actions}>
                  <button type="button" className={styles.button} onClick={openAddTenantModal}>
                    Create Tenant
                  </button>
                  <button
                    type="button"
                    className={tenantManageView === "checklist" ? styles.button : styles.ghostButton}
                    onClick={openChecklistManager}
                  >
                    Manage Checklist
                  </button>
                </div>
              </div>

              {tenantManageView === "checklist" ? (
                tenants.length === 0 ? (
                  <div className={styles.emptyCard}>No tenants found.</div>
                ) : (
                  <section className={styles.controlCard}>
                    <label className={styles.label} htmlFor="checklist-tenant-select">
                      Tenant
                    </label>
                    <select
                      id="checklist-tenant-select"
                      className={styles.select}
                      value={selectedChecklistTenantId}
                      onChange={(event) => handleChecklistTenantChange(event.target.value)}
                    >
                      <option value="">Select tenant</option>
                      {tenants.map((tenant) => (
                        <option key={tenant.id} value={tenant.tenantId}>
                          {tenant.tenantName}
                        </option>
                      ))}
                    </select>

                    {checklistAutoLoading ? (
                      <p className={styles.subtitle}>Scanning tenant setup and published content to auto-check items...</p>
                    ) : null}

                    {selectedChecklistTenantId ? (
                      <>
                        <div className={styles.radioRow}>
                          <label className={styles.radioPill}>
                            <input
                              type="checkbox"
                              checked={checklistForm.mailConfigReady}
                              onChange={(event) =>
                                setChecklistForm((prev) => ({ ...prev, mailConfigReady: event.target.checked }))
                              }
                            />
                            Mail configuration validated
                          </label>
                          <label className={styles.radioPill}>
                            <input
                              type="checkbox"
                              checked={checklistForm.walletConfigReady}
                              onChange={(event) =>
                                setChecklistForm((prev) => ({ ...prev, walletConfigReady: event.target.checked }))
                              }
                            />
                            Wallet configuration validated
                          </label>
                          <label className={styles.radioPill}>
                            <input
                              type="checkbox"
                              checked={checklistForm.botConfigReady}
                              onChange={(event) =>
                                setChecklistForm((prev) => ({ ...prev, botConfigReady: event.target.checked }))
                              }
                            />
                            Bot configuration validated
                          </label>
                          <label className={styles.radioPill}>
                            <input
                              type="checkbox"
                              checked={checklistForm.contentPublished}
                              onChange={(event) =>
                                setChecklistForm((prev) => ({ ...prev, contentPublished: event.target.checked }))
                              }
                            />
                            At least one content item published
                          </label>
                        </div>

                        <p className={styles.subtitle}>
                          Checklist status: {isChecklistComplete(checklistForm) ? "Complete" : "Incomplete"}
                        </p>

                        <div className={styles.actions}>
                          <button type="button" className={styles.button} onClick={saveTenantChecklist} disabled={busy}>
                            Save Checklist
                          </button>
                          <button type="button" className={styles.ghostButton} onClick={() => selectedChecklistTenant && openEditTenantModal(selectedChecklistTenant)}>
                            Open Tenant Edit
                          </button>
                        </div>
                      </>
                    ) : null}
                  </section>
                )
              ) : tenants.length === 0 ? (
                <div className={styles.emptyCard}>No tenants found.</div>
              ) : (
                <div className={styles.userStack}>
                  {tenants.map((item) => (
                    <section key={item.id} className={styles.userItem}>
                      <div>
                        <p className={styles.userName}>{item.tenantName}</p>
                        <p className={styles.userMeta}>Tenant ID: {item.tenantId}</p>
                        <p className={styles.userMeta}>Domain: {item.domainName || "-"}</p>
                        <p className={styles.userMeta}>Root Context: {item.rootContext || "-"}</p>
                      </div>

                      <div className={styles.userActions}>
                        <span className={styles.statusBadge}>{item.status}</span>
                        <button type="button" className={styles.rowAction} onClick={() => openEditTenantModal(item)}>
                          Edit
                        </button>
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </article>
          ) : null}

          {activeMenu === "tools" ? <AssessmentsSection tenants={tenants} isSuperAdmin={profile.userType === "superadmin"} /> : null}

          {activeMenu === "coins" ? (
            <ManageCoinsSection
              tenants={tenants}
              adminUserId={profile.id}
              onCoinsAssigned={() => {
                void loadDashboardStats();
              }}
            />
          ) : null}


          {activeMenu === "earning-packages" ? (
            profile && <ManageEarningPackagesPage operatorId={profile.id} />
          ) : null}

          {activeMenu === "approve-requests" ? (
            profile && <ApproveRequestsPage operatorId={profile.id} initialTab={approvalTab} />
          ) : null}

          {activeMenu === "logs" ? <LogsPage tenants={tenants} /> : null}

          {activeMenu === "notifications" ? (
            <ManageNotificationsSection tenants={tenants} operatorId={profile.id} />
          ) : null}

          {activeMenu === "orders" ? <ManageOrdersSection /> : null}

          {activeMenu === "resources" ? (
            <ResourcesSection tenants={tenants} isSuperAdmin={profile.userType === "superadmin"} />
          ) : null}

          {activeMenu === "categories" ? (
            <ManageCategoriesPage operatorId={profile.id} />
          ) : null}

          {activeMenu === "seed-data" ? (
            <SeedDataPage />
          ) : null}

          {activeMenu === "referrals" ? (
            <article className={styles.card}>
              <h2>Manage Referrals</h2>
              <p className={styles.subtitle}>
                View platform-wide referrals, filter by role/type/status, and send reminder placeholder mails.
              </p>

              <div className={styles.controlCard}>
                <div className={styles.referralFilterGrid}>
                  <label className={styles.filterField}>
                    <span className={styles.filterLabel}>Tenant</span>
                    <select
                      className={styles.select}
                      value={referralTenantFilter}
                      onChange={(event) => setReferralTenantFilter(event.target.value)}
                    >
                      <option value="all">All Tenants</option>
                      {tenants.map((tenant) => (
                        <option key={tenant.id} value={tenant.id}>{tenant.tenantName}</option>
                      ))}
                    </select>
                  </label>

                  <label className={styles.filterField}>
                    <span className={styles.filterLabel}>Referrer Role</span>
                    <select
                      className={styles.select}
                      value={referralRoleFilter}
                      onChange={(event) => setReferralRoleFilter(event.target.value as ReferralRoleFilter)}
                    >
                      <option value="all">All</option>
                      <option value="company">Company</option>
                      <option value="professional">Professional</option>
                      <option value="individual">Individual</option>
                    </select>
                  </label>

                  <label className={styles.filterField}>
                    <span className={styles.filterLabel}>Referral Type</span>
                    <select
                      className={styles.select}
                      value={referralTypeFilter}
                      onChange={(event) => setReferralTypeFilter(event.target.value as ReferralTypeFilter)}
                    >
                      <option value="all">All</option>
                      <option value="coach">Coach</option>
                      <option value="individual">Individual</option>
                    </select>
                  </label>

                  <label className={styles.filterField}>
                    <span className={styles.filterLabel}>Status</span>
                    <select
                      className={styles.select}
                      value={referralStatusFilter}
                      onChange={(event) => setReferralStatusFilter(event.target.value as ReferralStatusFilter)}
                    >
                      <option value="all">All</option>
                      <option value="referred">Referred</option>
                      <option value="reminded">Reminded</option>
                      <option value="joined">Joined</option>
                    </select>
                  </label>

                  <div className={styles.filterField} style={{ justifyContent: "flex-end" }}>
                    <span className={styles.filterLabel}>&nbsp;</span>
                    <button
                      type="button"
                      className={styles.button}
                      onClick={() => void loadReferrals()}
                    >
                      Search
                    </button>
                  </div>
                </div>

                <div className={styles.actions} style={{ marginTop: "14px" }}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy || selectedReferralIds.length === 0}
                    onClick={handleSuperAdminReminderSend}
                  >
                    Send Reminder
                  </button>
                  <button
                    type="button"
                    className={styles.ghostButton}
                    onClick={() => setSelectedReferralIds(referrals.map((entry) => entry.id))}
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    className={styles.ghostButton}
                    onClick={() => setSelectedReferralIds([])}
                  >
                    Clear Selection
                  </button>
                </div>
              </div>

              {referrals.length === 0 ? (
                <div className={styles.emptyCard}>No referrals found.</div>
              ) : (
                <div className={styles.userStack}>
                  {referrals.map((item) => (
                    <section key={item.id} className={styles.userItem}>
                      <div>
                        <p className={styles.userName}>{item.referredEmail || item.referredPhone}</p>
                        <p className={styles.userMeta}>Referred Type: {item.referredType}</p>
                        <p className={styles.userMeta}>Referrer: {item.referrerName} ({item.referrerRole})</p>
                        <p className={styles.userMeta}>Phone: {item.referredPhone}</p>
                      </div>

                      <div className={styles.userActions}>
                        <label className={styles.radioPill}>
                          <input
                            type="checkbox"
                            checked={selectedReferralIds.includes(item.id)}
                            disabled={item.status === "joined"}
                            onChange={(event) => {
                              if (event.target.checked) {
                                setSelectedReferralIds((prev) => Array.from(new Set([...prev, item.id])));
                                return;
                              }
                              setSelectedReferralIds((prev) => prev.filter((id) => id !== item.id));
                            }}
                          />
                          Select
                        </label>
                        <span className={styles.statusBadge}>{item.status}</span>
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </article>
          ) : null}

          {activeMenu === "activities" ? (
            <article className={styles.card}>
              <h2>Activities</h2>
              <p className={styles.subtitle}>Use one workflow to review your activities, assign new activities, and track assigned outcomes.</p>

              <div className={styles.filterRow}>
                {([
                  { key: "my-activities", label: "My Activities" },
                  { key: "assign-activity", label: "Assign Activities" },
                  { key: "assigned-activities", label: "Assigned Activities" },
                ] as const).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    className={`${styles.filterPill} ${activitiesTab === tab.key ? styles.filterPillActive : ""}`}
                    onClick={() => setActivitiesTab(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activitiesTab === "my-activities" ? (
                <div className={styles.emptyCard}>
                  Super Admin accounts are global operators and do not receive direct assignments. Use Assign Activities and Assigned Activities tabs for tenant activity workflows.
                </div>
              ) : null}

              {activitiesTab === "assign-activity" ? (
                <>
                  <div className={styles.filterRow}>
                    <label className={styles.filterLabel} htmlFor="assign-tenant-filter">Select Tenant</label>
                    <select
                      id="assign-tenant-filter"
                      className={styles.select}
                      value={selectedAssignTenant}
                      onChange={(event) => setSelectedAssignTenant(event.target.value)}
                    >
                      <option value="">Choose tenant</option>
                      {tenants.map((tenant) => (
                        <option key={tenant.id} value={tenant.tenantId}>
                          {tenant.tenantName}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedAssignTenant ? (
                    <AssignActivitiesPage
                      tenantId={selectedAssignTenant}
                      role="superadmin"
                      actorUserId={profile?.id ?? authUser?.uid ?? ""}
                      actorName={profile?.fullName ?? "Super Admin"}
                      showHeader={false}
                      embedded
                    />
                  ) : (
                    <p className={styles.subtitle}>Select a tenant to continue.</p>
                  )}
                </>
              ) : null}

              {activitiesTab === "assigned-activities" ? (
                <>
                  {assignedActivities.length === 0 ? (
                    <div className={styles.emptyCard}>No assigned activities found.</div>
                  ) : (
                    <div className={styles.userStack}>
                      {assignedActivities.map((item) => (
                        <section key={item.id} className={styles.userItem}>
                          <div>
                            <p className={styles.userName}>{item.activityTitle}</p>
                            <p className={styles.userMeta}>Type: {item.activityType}</p>
                            <p className={styles.userMeta}>Assigned to: {item.assigneeFullName || "-"}</p>
                            <p className={styles.userMeta}>Status: {item.status}</p>
                            <p className={styles.userMeta}>Assigned on: {formatAssignedAt(item.createdAt)}</p>
                          </div>

                          <div className={styles.userActions}>
                            {item.activityType === "assessment" && item.status === "completed" ? (
                              <Link href={`/${item.tenantId}/my-activities/assessment-report/${item.id}`} className={styles.rowAction}>
                                Open Report
                              </Link>
                            ) : null}
                          </div>
                        </section>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </article>
          ) : null}
        </section>

        {authError ? <p className={styles.error}>{authError}</p> : null}
        {info ? <p className={styles.info}>{info}</p> : null}
      </div>

      {userModalOpen ? (
        <div
          className={styles.modalOverlay}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setUserModalOpen(false);
            }
          }}
        >
          <section className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3>{userForm.id ? "Edit User" : "Add User"}</h3>
              <button
                type="button"
                className={styles.modalCloseButton}
                onClick={() => setUserModalOpen(false)}
                aria-label="Close user modal"
              >
                x
              </button>
            </div>

            <div className={styles.modalBody}>

            <label className={styles.label} htmlFor="user-name">
              Name (shared across studios)
            </label>
            <input
              id="user-name"
              className={styles.input}
              value={userForm.fullName}
              onChange={(event) => setUserForm((prev) => ({ ...prev, fullName: event.target.value }))}
            />

            <label className={styles.label} htmlFor="user-email">
              Email (shared; read-only)
            </label>
            <input
              id="user-email"
              className={styles.input}
              value={userForm.email}
              readOnly
            />

            <label className={styles.label} htmlFor="user-phone">
              Phone (shared across studios)
            </label>
            <input
              id="user-phone"
              className={styles.input}
              value={userForm.phoneE164}
              onChange={(event) => setUserForm((prev) => ({ ...prev, phoneE164: event.target.value }))}
            />

            <label className={styles.label} htmlFor="user-type">
              Studio Role
            </label>
            <select
              id="user-type"
              className={styles.select}
              value={userForm.userType}
              onChange={(event) =>
                setUserForm((prev) => {
                  const role = event.target.value as AppUserType;
                  return { ...prev, userType: role,
                    associatedCompanyId: role === "company" ? "" : prev.associatedCompanyId,
                    associatedProfessionalId: role !== "individual" ? "" : prev.associatedProfessionalId };
                })
              }
              disabled={userForm.userType === "superadmin"}
            >
              {userForm.userType === "superadmin" ? <option value="superadmin">Superadmin</option> : null}
              <option value="company">Company</option>
              <option value="professional">Professional</option>
              <option value="individual">Individual</option>
            </select>

            <label className={styles.label} htmlFor="user-status">
              {userForm.userType === "superadmin" ? "Platform Status" : "Studio Status"}
            </label>
            <select
              id="user-status"
              className={styles.select}
              value={userForm.status}
              onChange={(event) => setUserForm((prev) => ({ ...prev, status: event.target.value as Status }))}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>

            <label className={styles.label} htmlFor="user-tenant-id">
              Tenant ID
            </label>
            <input
              id="user-tenant-id"
              className={styles.input}
              value={userForm.tenantId}
              readOnly
            />

            <label className={styles.label} htmlFor="user-company-name">
              Studio Company Name (display)
            </label>
            <input
              id="user-company-name"
              className={styles.input}
              value={userForm.companyName}
              onChange={(event) => setUserForm((prev) => ({ ...prev, companyName: event.target.value }))}
              disabled={userForm.userType === "superadmin"}
            />

            {userForm.userType !== "company" && userForm.userType !== "superadmin" ? (
              <>
                <label className={styles.label} htmlFor="user-associated-company">Associated Company</label>
                <select id="user-associated-company" className={styles.select} value={userForm.associatedCompanyId}
                  onChange={(event) => setUserForm((prev) => ({ ...prev, associatedCompanyId: event.target.value }))}>
                  <option value="">No associated company</option>
                  {userForm.associatedCompanyId && !users.some((entry) => entry.id === userForm.associatedCompanyId && entry.tenantId === userForm.tenantId && entry.userType === "company" && entry.status === "active") ? (
                    <option value={userForm.associatedCompanyId}>Unavailable company — clear to continue</option>
                  ) : null}
                  {users.filter((entry) => !entry.isInvitation && entry.tenantId === userForm.tenantId && entry.userType === "company" && entry.status === "active" && entry.id !== userForm.id).map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.companyName || entry.fullName} ({entry.email})</option>
                  ))}
                </select>
              </>
            ) : null}
            {userForm.userType === "individual" ? (
              <>
                <label className={styles.label} htmlFor="user-associated-professional">Associated Professional</label>
                <select id="user-associated-professional" className={styles.select} value={userForm.associatedProfessionalId}
                  onChange={(event) => setUserForm((prev) => ({ ...prev, associatedProfessionalId: event.target.value }))}>
                  <option value="">No associated professional</option>
                  {userForm.associatedProfessionalId && !users.some((entry) => entry.id === userForm.associatedProfessionalId && entry.tenantId === userForm.tenantId && entry.userType === "professional" && entry.status === "active") ? (
                    <option value={userForm.associatedProfessionalId}>Unavailable professional — clear to continue</option>
                  ) : null}
                  {users.filter((entry) => !entry.isInvitation && entry.tenantId === userForm.tenantId && entry.userType === "professional" && entry.status === "active" && entry.id !== userForm.id).map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.fullName} ({entry.email})</option>
                  ))}
                </select>
              </>
            ) : null}

            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={saveUser} disabled={busy}>
                Save
              </button>
              <button type="button" className={styles.ghostButton} onClick={() => setUserModalOpen(false)}>
                Cancel
              </button>
            </div>
            </div>
          </section>
        </div>
      ) : null}

      {tenantModalOpen ? (
        <div
          className={styles.modalOverlay}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setTenantModalOpen(false);
            }
          }}
        >
          <section className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3>Tenant</h3>
              <button
                type="button"
                className={styles.modalCloseButton}
                onClick={() => setTenantModalOpen(false)}
                aria-label="Close tenant modal"
              >
                x
              </button>
            </div>

            <div className={styles.modalBody}>

            <label className={styles.label} htmlFor="tenant-id">
              Tenant ID
            </label>
            <input
              id="tenant-id"
              className={styles.input}
              value={tenantForm.tenantId}
              onChange={(event) => setTenantForm((prev) => ({ ...prev, tenantId: event.target.value }))}
            />

            <label className={styles.label} htmlFor="tenant-name">
              Tenant Name
            </label>
            <input
              id="tenant-name"
              className={styles.input}
              value={tenantForm.tenantName}
              onChange={(event) => setTenantForm((prev) => ({ ...prev, tenantName: event.target.value }))}
            />

            <label className={styles.label} htmlFor="domain-name">
              Domain Name
            </label>
            <input
              id="domain-name"
              className={styles.input}
              value={tenantForm.domainName}
              onChange={(event) => setTenantForm((prev) => ({ ...prev, domainName: event.target.value }))}
            />

            <label className={styles.label} htmlFor="root-context">
              Root Context
            </label>
            <input
              id="root-context"
              className={styles.input}
              value={tenantForm.rootContext}
              onChange={(event) => setTenantForm((prev) => ({ ...prev, rootContext: event.target.value }))}
            />

            <label className={styles.label} htmlFor="tenant-status">
              Status
            </label>
            <select
              id="tenant-status"
              className={styles.select}
              value={tenantForm.status}
              onChange={(event) => setTenantForm((prev) => ({ ...prev, status: event.target.value as Status }))}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>

            {!isChecklistComplete(tenantForm.activationChecklist) ? (
              <p className={styles.subtitle}>Activation is blocked until all checklist items are complete.</p>
            ) : null}

            <section className={styles.tenantConfigBlock}>
              <h4 className={styles.tenantConfigTitle}>Competency Framework</h4>
              <label className={styles.label} htmlFor="tenant-competency-framework">
                Applied Framework
              </label>
              <select
                id="tenant-competency-framework"
                className={styles.select}
                value={tenantForm.competencyFramework.competencyId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  const selectedFramework = tenantCompetencyFrameworks.find((item) => item.id === nextId);
                  setTenantForm((prev) => ({
                    ...prev,
                    competencyFramework: {
                      competencyId: nextId,
                      competencyName: selectedFramework?.name ?? "",
                    },
                  }));
                }}
              >
                <option value="">No framework selected</option>
                {tenantCompetencyFrameworks.map((framework) => (
                  <option key={framework.id} value={framework.id}>{framework.name}</option>
                ))}
              </select>
              {selectedTenantFramework ? (
                <p className={styles.subtitle} aria-live="polite">
                  <strong>Competency levels:</strong>{" "}
                  {selectedTenantFramework.levels.map((level) => level.label).join(", ")}
                </p>
              ) : null}
              <p className={styles.subtitle}>
                The standard frameworks are added to this tenant automatically when you save.
              </p>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Tenant Activation Checklist</p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.activationChecklist.mailConfigReady}
                    onChange={(event) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        activationChecklist: {
                          ...prev.activationChecklist,
                          mailConfigReady: event.target.checked,
                        },
                      }))
                    }
                  />
                  Mail configuration validated
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.activationChecklist.walletConfigReady}
                    onChange={(event) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        activationChecklist: {
                          ...prev.activationChecklist,
                          walletConfigReady: event.target.checked,
                        },
                      }))
                    }
                  />
                  Wallet configuration validated
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.activationChecklist.botConfigReady}
                    onChange={(event) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        activationChecklist: {
                          ...prev.activationChecklist,
                          botConfigReady: event.target.checked,
                        },
                      }))
                    }
                  />
                  Bot configuration validated
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.activationChecklist.contentPublished}
                    onChange={(event) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        activationChecklist: {
                          ...prev.activationChecklist,
                          contentPublished: event.target.checked,
                        },
                      }))
                    }
                  />
                  At least one content item published
                </label>
              </div>

              <p className={styles.subtitle}>
                Checklist status: {isChecklistComplete(tenantForm.activationChecklist) ? "Complete" : "Incomplete"}
              </p>
            </section>

            <section className={styles.tenantConfigBlock}>
              <h4 className={styles.tenantConfigTitle}>Landing Page Configuration</h4>

              <p className={styles.tenantSubLabel}>Visible Sections</p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.landingConfig.sectionPrograms}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, sectionPrograms: event.target.checked } }))}
                  />
                  Programs
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.landingConfig.sectionTools}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, sectionTools: event.target.checked } }))}
                  />
                  Tools
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.landingConfig.sectionEvents}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, sectionEvents: event.target.checked } }))}
                  />
                  Events
                </label>
              </div>

              <div className={styles.tenantConfigGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="carousel-programs">
                    Programs Limit
                  </label>
                  <input
                    id="carousel-programs"
                    type="number"
                    min={1}
                    max={50}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.landingConfig.carouselPrograms}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, carouselPrograms: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="carousel-tools">
                    Tools Limit
                  </label>
                  <input
                    id="carousel-tools"
                    type="number"
                    min={1}
                    max={50}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.landingConfig.carouselTools}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, carouselTools: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="carousel-events">
                    Events Limit
                  </label>
                  <input
                    id="carousel-events"
                    type="number"
                    min={1}
                    max={50}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.landingConfig.carouselEvents}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, carouselEvents: Number(event.target.value) } }))}
                  />
                </div>
              </div>

              <div className={styles.tenantConfigGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="label-programs">
                    Programs Section Label
                  </label>
                  <input
                    id="label-programs"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. Learning Journeys"
                    value={tenantForm.landingConfig.labelPrograms}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, labelPrograms: event.target.value } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="label-tools">
                    Tools Section Label
                  </label>
                  <input
                    id="label-tools"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. Assessment Centre"
                    value={tenantForm.landingConfig.labelTools}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, labelTools: event.target.value } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="label-events">
                    Events Section Label
                  </label>
                  <input
                    id="label-events"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. Live Sessions"
                    value={tenantForm.landingConfig.labelEvents}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, labelEvents: event.target.value } }))}
                  />
                </div>
              </div>

              <p className={styles.tenantSubLabel}>Section Intro Copy</p>
              <div className={styles.tenantConfigStack}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="intro-programs">
                    Programs Intro
                  </label>
                  <textarea
                    id="intro-programs"
                    className={`${styles.input} ${styles.compactInput} ${styles.compactTextarea}`}
                    value={tenantForm.landingConfig.introPrograms}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, introPrograms: event.target.value } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="intro-tools">
                    Tools Intro
                  </label>
                  <textarea
                    id="intro-tools"
                    className={`${styles.input} ${styles.compactInput} ${styles.compactTextarea}`}
                    value={tenantForm.landingConfig.introTools}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, introTools: event.target.value } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="intro-events">
                    Events Intro
                  </label>
                  <textarea
                    id="intro-events"
                    className={`${styles.input} ${styles.compactInput} ${styles.compactTextarea}`}
                    value={tenantForm.landingConfig.introEvents}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, landingConfig: { ...prev.landingConfig, introEvents: event.target.value } }))}
                  />
                </div>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Wallet Configuration</p>
              <div className={styles.tenantConfigGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="superadmin-opening-coins">
                      Opening Credit
                  </label>
                  <input
                    id="superadmin-opening-coins"
                    type="number"
                    min={0}
                    max={100000000}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.superAdminOpeningCoins}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, superAdminOpeningCoins: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="registration-coins">
                    Registration Free Coins
                  </label>
                  <input
                    id="registration-coins"
                    type="number"
                    min={0}
                    max={1000}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.registrationFreeCoins}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, registrationFreeCoins: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="referral-coins">
                    Referral Free Coins
                  </label>
                  <input
                    id="referral-coins"
                    type="number"
                    min={0}
                    max={1000}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.referralFreeCoins}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, referralFreeCoins: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="cashout-credit-cost">
                    Cashout Credit (Rs)
                  </label>
                  <input
                    id="cashout-credit-cost"
                    type="number"
                    min={0}
                    step="0.01"
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.cashoutCreditCost}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, cashoutCreditCost: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="cashout-cashback-percentage">
                    Cashout Cashback %
                  </label>
                  <input
                    id="cashout-cashback-percentage"
                    type="number"
                    min={0}
                    max={100}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.cashoutCashbackPercentage}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, cashoutCashbackPercentage: Number(event.target.value) } }))}
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="cashout-minimum-credits">
                    Cashout Minimum Credits
                  </label>
                  <input
                    id="cashout-minimum-credits"
                    type="number"
                    min={1}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.walletConfig.cashoutMinimumCredits}
                    onChange={(event) => setTenantForm((prev) => ({ ...prev, walletConfig: { ...prev.walletConfig, cashoutMinimumCredits: Number(event.target.value) } }))}
                  />
                </div>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Mail Configuration</p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.mailConfig.enabled}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        mailConfig: { ...prev.mailConfig, enabled: e.target.checked },
                      }))
                    }
                  />
                  Enable Mail Sending
                </label>
              </div>

              <div className={styles.tenantConfigGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="mail-from-email">
                    From Email
                  </label>
                  <input
                    id="mail-from-email"
                    type="email"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. contact@coachingstudio.in"
                    value={tenantForm.mailConfig.fromEmail}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        mailConfig: { ...prev.mailConfig, fromEmail: e.target.value },
                      }))
                    }
                  />
                </div>

                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="mail-from-name">
                    From Name
                  </label>
                  <input
                    id="mail-from-name"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. Coaching Studio"
                    value={tenantForm.mailConfig.fromName}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        mailConfig: { ...prev.mailConfig, fromName: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Bot Configuration</p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input type="checkbox" checked={tenantForm.botConfig.visible} onChange={(e) => setTenantForm((prev) => ({ ...prev, botConfig: { ...prev.botConfig, visible: e.target.checked } }))} />
                  Bot Visible
                </label>
                <label className={styles.radioPill}>
                  <input type="checkbox" checked={tenantForm.botConfig.studioBotEnabled} onChange={(e) => setTenantForm((prev) => ({ ...prev, botConfig: { ...prev.botConfig, studioBotEnabled: e.target.checked } }))} />
                  Studio Bot
                </label>
                <label className={styles.radioPill}>
                  <input type="checkbox" checked={tenantForm.botConfig.professionalBotEnabled} onChange={(e) => setTenantForm((prev) => ({ ...prev, botConfig: { ...prev.botConfig, professionalBotEnabled: e.target.checked } }))} />
                  Professional Bot
                </label>
              </div>
              <div className={styles.tenantConfigGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="bot-persona-name">Persona Name</label>
                  <input
                    id="bot-persona-name"
                    className={`${styles.input} ${styles.compactInput}`}
                    placeholder="e.g. Coach Dinesh"
                    value={tenantForm.botConfig.personaName}
                    onChange={(e) => setTenantForm((prev) => ({ ...prev, botConfig: { ...prev.botConfig, personaName: e.target.value } }))}
                  />
                </div>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="bot-persona-avatar">Persona Avatar</label>
                  <input
                    id="bot-persona-avatar"
                    className={styles.input}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(event) => handleBotAvatarUpload(event.target.files?.[0] ?? null)}
                    disabled={busy || botAvatarUploadBusy}
                  />
                  <p className={styles.subtitle}>
                    {botAvatarFileName
                      ? `Selected: ${botAvatarFileName}`
                      : tenantForm.botConfig.personaAvatar
                        ? "Existing avatar will be kept unless you upload a replacement."
                        : "Upload a JPG, PNG, or WebP image up to 2MB."}
                  </p>
                </div>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="bot-message-cap">Message Cap</label>
                  <input
                    id="bot-message-cap"
                    type="number"
                    min={1}
                    max={20}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.botConfig.messageCap}
                    onChange={(e) => setTenantForm((prev) => ({ ...prev, botConfig: { ...prev.botConfig, messageCap: Number(e.target.value) } }))}
                  />
                </div>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Leads</p>
              <p className={styles.subtitle}>
                Enable lead types for this tenant. Lead fees are managed from the Lead Fees tab in Manage Earning Packages.
              </p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.leadConfig.enableCompanyLead}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        leadConfig: {
                          ...prev.leadConfig,
                          enableCompanyLead: e.target.checked,
                          companyLeadFee: e.target.checked ? prev.leadConfig.companyLeadFee : 0,
                        },
                      }))
                    }
                  />
                  Enable Company Lead
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.leadConfig.enableCoachLead}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        leadConfig: {
                          ...prev.leadConfig,
                          enableCoachLead: e.target.checked,
                          coachLeadFee: e.target.checked ? prev.leadConfig.coachLeadFee : 0,
                        },
                      }))
                    }
                  />
                  Enable Coach Lead
                </label>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.leadConfig.enableIndividualLead}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        leadConfig: {
                          ...prev.leadConfig,
                          enableIndividualLead: e.target.checked,
                          individualLeadFee: e.target.checked ? prev.leadConfig.individualLeadFee : 0,
                        },
                      }))
                    }
                  />
                  Enable Individual Lead
                </label>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Development Plan</p>
              <p className={styles.subtitle}>
                Controls whether Development Plan appears in the Actions menu and sets the tenant-level free-plan count and extra-plan fee.
              </p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.developmentConfig.enabled}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        developmentConfig: {
                          ...prev.developmentConfig,
                          enabled: e.target.checked,
                          freePlans: e.target.checked ? prev.developmentConfig.freePlans : 0,
                          costPerPlanCredits: e.target.checked ? prev.developmentConfig.costPerPlanCredits : 0,
                        },
                      }))
                    }
                  />
                  Enable Development Plan
                </label>
              </div>
              <div className={styles.compactFieldGrid}>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="development-free-plans">No. of Free Development Plans</label>
                  <input
                    id="development-free-plans"
                    type="number"
                    min={0}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.developmentConfig.freePlans}
                    disabled={!tenantForm.developmentConfig.enabled}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        developmentConfig: {
                          ...prev.developmentConfig,
                          freePlans: Number(e.target.value),
                        },
                      }))
                    }
                  />
                </div>
                <div className={styles.compactField}>
                  <label className={styles.compactLabel} htmlFor="development-plan-cost">Cost per Plan (Credits)</label>
                  <input
                    id="development-plan-cost"
                    type="number"
                    min={0}
                    className={`${styles.input} ${styles.compactInput}`}
                    value={tenantForm.developmentConfig.costPerPlanCredits}
                    disabled={!tenantForm.developmentConfig.enabled}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        developmentConfig: {
                          ...prev.developmentConfig,
                          costPerPlanCredits: Number(e.target.value),
                        },
                      }))
                    }
                  />
                </div>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Referrals</p>
              <p className={styles.subtitle}>
                Controls whether the References menu item is shown in My Account for Company, Coach, and Individual users.
              </p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.referralConfig.enableReferrals}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        referralConfig: { ...prev.referralConfig, enableReferrals: e.target.checked },
                      }))
                    }
                  />
                  Enable Referrals
                </label>
              </div>
            </section>

            <section className={styles.tenantConfigBlock}>
              <p className={styles.tenantSubLabel}>Search & Messages</p>
              <p className={styles.subtitle}>
                Master toggle for the universal Search and Messages features. When off, the
                Search and Messages menu items are hidden across all studio menus. When on,
                only the items checked below appear as searchable categories.
              </p>
              <div className={styles.radioRow}>
                <label className={styles.radioPill}>
                  <input
                    type="checkbox"
                    checked={tenantForm.searchConfig.enabled}
                    onChange={(e) =>
                      setTenantForm((prev) => ({
                        ...prev,
                        searchConfig: { ...prev.searchConfig, enabled: e.target.checked },
                      }))
                    }
                  />
                  Enable Search
                </label>
              </div>
              {tenantForm.searchConfig.enabled ? (
                <div className={styles.radioRow} style={{ marginTop: 8 }}>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.programs}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, programs: e.target.checked },
                        }))
                      }
                    />
                    Programs
                  </label>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.assessments}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, assessments: e.target.checked },
                        }))
                      }
                    />
                    Assessments
                  </label>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.events}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, events: e.target.checked },
                        }))
                      }
                    />
                    Events
                  </label>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.professional}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, professional: e.target.checked },
                        }))
                      }
                    />
                    Professional
                  </label>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.individual}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, individual: e.target.checked },
                        }))
                      }
                    />
                    Individual
                  </label>
                  <label className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={tenantForm.searchConfig.company}
                      onChange={(e) =>
                        setTenantForm((prev) => ({
                          ...prev,
                          searchConfig: { ...prev.searchConfig, company: e.target.checked },
                        }))
                      }
                    />
                    Company
                  </label>
                </div>
              ) : null}
            </section>

            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={saveTenant} disabled={busy}>
                Save Tenant
              </button>
              <button type="button" className={styles.ghostButton} onClick={() => setTenantModalOpen(false)}>
                Cancel
              </button>
            </div>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
